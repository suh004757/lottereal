-- 047: durable, recipient-gated content batches for the private request watcher.
-- SQL Editor only. Apply once after 043 and 045; the second apply is rejected.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_request_watch_events') is null
     or to_regclass('public.pf_request_watch_clock') is null
     or to_regclass('public.inquiries') is null
     or to_regclass('public.pf_alert_recipients') is null
     or to_regclass('public.pf_alert_work') is null
     or to_regprocedure('public.pf_record_request_watch_event()') is null
     or to_regprocedure('public.pf_request_watch_counts(timestamp with time zone)') is null then
    raise exception '047 prerequisite missing: apply 043 and 045 first';
  end if;
  if exists (
       select from pg_catalog.pg_attribute
        where attrelid = 'public.pf_request_watch_events'::regclass
          and attname = 'source_id' and not attisdropped
     )
     or to_regprocedure('public.pf_request_watch_batch(timestamp with time zone,timestamp with time zone,text)') is not null
     or to_regprocedure('public.alert_watch_connections()') is not null
     or to_regprocedure('public.alert_watch_disconnect(text,timestamp with time zone)') is not null
     or exists (select from pg_catalog.pg_trigger
                 where tgrelid = 'public.inquiries'::regclass
                   and tgname = 'inquiries_request_watch_event' and not tgisinternal) then
    raise exception '047 already or partially applied';
  end if;
  if not exists (
       select from pg_catalog.pg_constraint
        where conrelid = 'public.pf_request_watch_events'::regclass
          and conname = 'pf_request_watch_events_event_kind_check'
          and contype = 'c'
          and pg_catalog.pg_get_constraintdef(oid) like '%listing_request%member_withdrawal%'
     ) then
    raise exception '047 prerequisite differs: 043 event-kind check missing';
  end if;
end $$;

-- Hold arrivals only while trigger shape and the anonymous legacy-inquiry counts
-- are installed. The 043 lock serializes event timestamps with watcher reads.
lock table public.pf_listing_requests, public.pf_members, public.inquiries
  in share row exclusive mode;
select pg_catalog.pg_advisory_xact_lock(43043, 1);

alter table public.pf_request_watch_events add column source_id uuid;
create index pf_request_watch_events_source_idx
  on public.pf_request_watch_events (event_kind, source_id, event_at)
  where source_id is not null;
alter table public.pf_request_watch_events
  drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events
  add constraint pf_request_watch_events_event_kind_check
  check (event_kind in ('listing_request', 'member_withdrawal', 'site_inquiry'));

-- Existing 043 events remain anonymous counts. Existing unread site/assistant
-- inquiries are also represented only as anonymous counts; content begins with
-- rows inserted after this migration installs the trigger.
with pending as (
  select i.id, row_number() over (order by i.created_at, i.id) as position
    from public.inquiries i
   where i.status = 'unread'
     and (i.metadata->>'source' = 'public-inquiry-mvp'
          or i.metadata->>'source_channel' in ('website', 'platform'))
), total as (
  select count(*)::bigint as n from pending
), base as (
  update public.pf_request_watch_clock
     set last_stamp = last_stamp + total.n * interval '1 microsecond'
    from total
   where singleton
   returning last_stamp
)
insert into public.pf_request_watch_events(event_kind, event_at, source_id)
select 'site_inquiry', b.last_stamp - (t.n - p.position) * interval '1 microsecond', null
  from pending p cross join total t cross join base b;

create or replace function public.pf_record_request_watch_event() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  kind text;
  source uuid;
  stamp timestamptz;
begin
  if tg_table_name = 'pf_listing_requests' then
    if new.status <> 'new' then return new; end if;
    kind := 'listing_request';
    source := new.id;
  elsif tg_table_name = 'pf_members' then
    if old.deletion_requested_at is not null or new.deletion_requested_at is null then return new; end if;
    kind := 'member_withdrawal';
    source := new.user_id;
  elsif tg_table_name = 'inquiries' then
    -- A referral source is not the intake surface; email receipts are separate.
    if new.status <> 'unread'
       or not coalesce(new.metadata->>'source' = 'public-inquiry-mvp'
                       or new.metadata->>'source_channel' in ('website', 'platform'), false) then
      return new;
    end if;
    kind := 'site_inquiry';
    source := new.id;
  else
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(43043, 1);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton
   returning last_stamp into stamp;
  insert into public.pf_request_watch_events(event_kind, event_at, source_id)
  values (kind, stamp, source);
  return new;
end;
$$;
revoke all on function public.pf_record_request_watch_event()
  from public, anon, authenticated, service_role;

create trigger inquiries_request_watch_event
after insert on public.inquiries
for each row execute function public.pf_record_request_watch_event();

create function public.alert_watch_connections()
returns table (label text, connected_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.label, case when r.status = 'active' then r.connected_at end
    from public.pf_alert_recipients r
   where (r.status = 'active' and r.connected_at is not null) or r.label = 'owner'
   order by r.label
$$;

create function public.alert_watch_disconnect(
  p_label text, p_connected_at timestamptz
)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public as $$
declare
  now_at timestamptz;
begin
  if p_label is null or p_label !~ '^[a-z0-9_]{1,20}$'
     or p_connected_at is null then
    return false;
  end if;

  -- The 045 lock plus connected_at comparison makes this a generation-checked
  -- disconnect: a stale watcher cannot remove a newer reconnection.
  perform pg_catalog.pg_advisory_xact_lock(4545, 1);
  perform 1 from public.pf_alert_recipients r
   where r.label = p_label and r.status = 'active'
     and r.connected_at = p_connected_at
   for update;
  if not found then return false; end if;

  now_at := clock_timestamp();
  delete from public.pf_alert_work w
   where w.label = p_label and w.action = 'connect';
  insert into public.pf_alert_work(label, action, generation, retry_at, created_at)
    values (p_label, 'remove', pg_catalog.gen_random_uuid(), now_at, now_at)
  on conflict (label, action) do update
    set generation = excluded.generation,
        code = null,
        code_expires_at = null,
        claim_until = null,
        retry_at = excluded.retry_at,
        created_at = excluded.created_at;
  update public.pf_alert_recipients
     set status = 'disconnected', connected_at = null, updated_at = now_at
   where label = p_label;
  return true;
end;
$$;

create function public.pf_request_watch_batch(
  p_since timestamptz,
  p_content_since timestamptz,
  p_label text
)
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, public as $$
declare
  upper_fence timestamptz;
  returned_fence timestamptz;
  recipient_active boolean;
  mode text;
  eligible boolean;
  item jsonb;
  detail_items jsonb := '[]'::jsonb;
  detail_count integer := 0;
  listing_count bigint := 0;
  withdrawal_count bigint := 0;
  inquiry_count bigint := 0;
  event record;
begin
  if p_since is null then
    raise exception 'watch cursor required' using errcode = '22023';
  end if;
  if p_label is null or p_label !~ '^[a-z0-9_]{1,20}$' then
    raise exception 'watch recipient required' using errcode = '22023';
  end if;

  select exists (
    select from public.pf_alert_recipients r
     where r.label = p_label and r.status = 'active'
       and r.connected_at is not null
  ) into recipient_active;

  perform pg_catalog.pg_advisory_xact_lock(43043, 1);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton
   returning last_stamp into upper_fence;
  if p_since > upper_fence then
    raise exception 'watch cursor is ahead of database fence' using errcode = '22023';
  end if;
  returned_fence := p_since;

  for event in
    select e.event_kind, e.event_at, e.source_id
      from public.pf_request_watch_events e
     where e.event_at > p_since and e.event_at <= upper_fence
       and (e.source_id is null or case e.event_kind
         when 'listing_request' then exists (select from public.pf_listing_requests r
                      where r.id = e.source_id and r.status in ('new', 'reviewing'))
         when 'member_withdrawal' then exists (select from public.pf_members m
                      where m.user_id = e.source_id and m.deletion_requested_at is not null
                        and not exists (select from public.pf_request_watch_events newer
                         where newer.event_kind = e.event_kind and newer.source_id = e.source_id
                           and newer.event_at > e.event_at))
         when 'site_inquiry' then exists (select from public.inquiries i
                      where i.id = e.source_id and i.status = 'unread')
         end)
     order by e.event_at
  loop
    eligible := false;
    item := null;

    if detail_count < 3 and recipient_active and p_content_since is not null
       and event.event_at > p_content_since and event.source_id is not null then
      if event.event_kind = 'listing_request' then
        select true,
          pg_catalog.jsonb_build_object(
            'event_at', event.event_at, 'kind', event.event_kind, 'id', r.id,
            'transaction_type', r.transaction_type,
            'property_type', r.property_type,
            'district', r.district,
            'price_manwon', r.price_manwon,
            'deposit_manwon', r.deposit_manwon,
            'monthly_rent_manwon', r.monthly_rent_manwon,
            'area_m2', r.area_m2, 'available_from', r.available_from,
            'message', r.description
          )
          into eligible, item
          from public.pf_listing_requests r
         where r.id = event.source_id and r.status in ('new', 'reviewing')
           and r.created_at > p_content_since;
      elsif event.event_kind = 'member_withdrawal' then
        select true,
          pg_catalog.jsonb_build_object(
            'event_at', event.event_at, 'kind', event.event_kind, 'id', m.user_id
          )
          into eligible, item
          from public.pf_members m
         where m.user_id = event.source_id and m.deletion_requested_at > p_content_since;
      elsif event.event_kind = 'site_inquiry' then
        select true,
          pg_catalog.jsonb_build_object(
            'event_at', event.event_at, 'kind', event.event_kind, 'id', i.id,
            'inquiry_type', i.metadata->>'inquiry_type',
            'callback_time', i.metadata->>'callback_time',
            'message', case when char_length(i.message) <= 1200 then
              case when i.metadata->>'source' = 'public-inquiry-mvp' then
                substring(i.message from '(?:^|\n)(?:문의 내용: |Inquiry details: )([^\n]*)$')
              else i.message end else '…' end
          )
          into eligible, item
          from public.inquiries i
         where i.id = event.source_id and i.status = 'unread'
           and i.created_at > p_content_since;
      end if;
    end if;
    eligible := coalesce(eligible, false);

    if mode is null then mode := case when eligible then 'details' else 'counts' end; end if;
    if mode = 'counts' and eligible then exit; end if;
    if mode = 'details' and not eligible then mode := 'overflow'; end if;

    returned_fence := event.event_at;
    if mode = 'details' then
      detail_items := detail_items || pg_catalog.jsonb_build_array(item);
      detail_count := detail_count + 1;
    elsif event.event_kind = 'listing_request' then
      listing_count := listing_count + 1;
    elsif event.event_kind = 'member_withdrawal' then
      withdrawal_count := withdrawal_count + 1;
    elsif event.event_kind = 'site_inquiry' then
      inquiry_count := inquiry_count + 1;
    end if;
  end loop;

  -- No event was pending. Advancing through the empty serialized fence avoids
  -- rescanning idle time; otherwise the fence is the last event actually emitted.
  if mode is null then returned_fence := upper_fence; end if;
  return pg_catalog.jsonb_build_object(
    'fence_at', returned_fence,
    'details', detail_items,
    'counts', pg_catalog.jsonb_build_object(
      'listing_request', listing_count,
      'member_withdrawal', withdrawal_count,
      'site_inquiry', inquiry_count
    )
  );
end;
$$;

revoke all on function public.alert_watch_connections(),
  public.alert_watch_disconnect(text,timestamptz),
  public.pf_request_watch_batch(timestamptz,timestamptz,text)
  from public, anon, authenticated, service_role;
grant execute on function public.alert_watch_connections(),
  public.alert_watch_disconnect(text,timestamptz),
  public.pf_request_watch_batch(timestamptz,timestamptz,text)
  to service_role;

commit;