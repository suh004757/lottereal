begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_seek_config (singleton boolean primary key check (singleton), enabled boolean not null default false);
insert into public.pf_seek_config(singleton) values (true);
create table public.pf_seek_places (name text primary key);
-- Keep this catalog in sync with the public complex catalog and seek neighborhoods.
insert into public.pf_seek_places(name) values
  ('가락동'),
  ('갤러리아팰리스'),
  ('레이크팰리스'),
  ('리센츠'),
  ('문정동'),
  ('방이동'),
  ('삼전동'),
  ('석촌동'),
  ('송파동'),
  ('신천동'),
  ('잠실동'),
  ('잠실엘스'),
  ('잠실우성'),
  ('잠실장미1차'),
  ('잠실장미2차'),
  ('잠실주공5단지'),
  ('트리지움'),
  ('파크리오');
create function public.pf_seek_choices(p_places text[]) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select cardinality(p_places) between 1 and 3 and
    (select count(distinct c.name) from unnest(p_places) p(name) join public.pf_seek_places c using(name)) = cardinality(p_places);
$$;
create table public.pf_seek_requests (
  id uuid primary key default gen_random_uuid(),
  public_id uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  transaction_type text not null check (transaction_type in ('전세','월세','매매','단기임대')),
  places text[] not null check (public.pf_seek_choices(places)),
  budget_manwon int not null check (budget_manwon between 1 and 999999999),
  monthly_rent_manwon int check (monthly_rent_manwon between 1 and 9999999),
  rooms text not null check (rooms in ('상관없어요','1개','2개','3개','4개 이상')),
  move_in text not null check (move_in in ('빨리','3개월 안','6개월 안','아직 몰라요')),
  needs text[] not null check (cardinality(needs) <= 3 and array_position(needs,null) is null and needs <@ array['주차','엘리베이터','반려동물','초등학교 가까이','지하철 가까이']),
  phone text not null check (phone ~ '^0[0-9]{8,10}$'),
  name text check (char_length(name) between 1 and 30),
  privacy_consent_version text not null check (privacy_consent_version = 'seek-2026-12-27'),
  publication_consent_version text check (publication_consent_version = 'seek-public-2026-12-27'),
  approved_at timestamptz,
  removed_at timestamptz,
  status text not null default 'new' check (status in ('new','contacted','searching','done')),
  check ((transaction_type in ('월세','단기임대')) = (monthly_rent_manwon is not null)),
  check (approved_at is null or publication_consent_version is not null),
  check (removed_at is null or publication_consent_version is not null)
);
create index pf_seek_requests_time on public.pf_seek_requests(created_at desc);
create index pf_seek_requests_phone_time on public.pf_seek_requests(phone,created_at desc);
create table public.pf_seek_audit (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.pf_seek_requests on delete cascade,
  event text not null,
  actor uuid,
  event_at timestamptz not null default clock_timestamp()
);
alter table public.pf_seek_requests enable row level security;
alter table public.pf_seek_config enable row level security;
alter table public.pf_seek_places enable row level security;
alter table public.pf_seek_audit enable row level security;
revoke all on public.pf_seek_requests, public.pf_seek_config, public.pf_seek_places, public.pf_seek_audit from public, anon, authenticated, service_role;
revoke all on function public.pf_seek_choices(text[]) from public, anon, authenticated, service_role;

create function public.pf_seek_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select enabled from public.pf_seek_config where singleton),false);
$$;
create function public.pf_submit_seek(p_transaction_type text, p_places text[], p_budget_manwon int,
  p_monthly_rent_manwon int, p_rooms text, p_move_in text, p_needs text[], p_phone text, p_name text,
  p_privacy_version text, p_publication_version text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare stamp timestamptz; request_id uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'seek unavailable' using errcode = '55000';
  end if;
  perform pg_advisory_xact_lock(33034,49);
  -- Lock the switch for the duration of an accepted submission.
  if not coalesce((select enabled from public.pf_seek_config where singleton for share),false) then
    raise exception 'seek unavailable' using errcode = '55000';
  end if;
  stamp := clock_timestamp();
  if p_privacy_version is distinct from 'seek-2026-12-27' or
    (p_publication_version is not null and p_publication_version <> 'seek-public-2026-12-27') or
    not coalesce(public.pf_seek_choices(p_places),false) or p_needs is null or
    cardinality(p_needs) <> (select count(distinct n) from unnest(p_needs) n) then
    raise exception 'invalid seek choices or consent' using errcode = '22023';
  end if;
  select array_agg(p order by p) into p_places from unnest(p_places) p;
  select coalesce(array_agg(n order by n),'{}') into p_needs from unnest(p_needs) n;
  p_name := nullif(btrim(p_name),'');
  if exists (select from public.pf_seek_requests r where r.phone = p_phone and r.created_at >= stamp - interval '10 minutes' and
    (r.transaction_type,r.places,r.budget_manwon,r.monthly_rent_manwon,r.rooms,r.move_in,r.needs,r.name,r.publication_consent_version)
    is not distinct from (p_transaction_type,p_places,p_budget_manwon,p_monthly_rent_manwon,p_rooms,p_move_in,p_needs,p_name,p_publication_version)) then return; end if;
  if (select count(*) from public.pf_seek_requests where phone = p_phone and created_at >= stamp - interval '24 hours') >= 3 or
     (select count(*) from public.pf_seek_requests where created_at >= stamp - interval '1 hour') >= 30 then
    raise exception 'seek limit reached' using errcode = 'P0001';
  end if;
  insert into public.pf_seek_requests(created_at,transaction_type,places,budget_manwon,monthly_rent_manwon,rooms,move_in,needs,phone,name,privacy_consent_version,publication_consent_version)
  values (stamp,p_transaction_type,p_places,p_budget_manwon,p_monthly_rent_manwon,p_rooms,p_move_in,p_needs,p_phone,p_name,p_privacy_version,p_publication_version)
  returning id into request_id;
  insert into public.pf_seek_audit(request_id,event) values (request_id,'submitted');
end;
$$;
create function public.pf_public_seeks() returns table (id uuid,transaction_type text,places text[],budget_manwon int,monthly_rent_manwon int,rooms text,move_in text,needs text[])
language sql stable security definer set search_path = pg_catalog, public as $$
  select r.public_id,r.transaction_type,r.places,r.budget_manwon,r.monthly_rent_manwon,r.rooms,r.move_in,r.needs
    from public.pf_seek_requests r where r.publication_consent_version is not null and r.status <> 'done'
    and r.approved_at between statement_timestamp() - interval '30 days' and statement_timestamp() and r.removed_at is null
    order by r.approved_at desc,r.public_id limit 6;
$$;

create function public.pf_admin_list_seeks(p_status text default null,p_offset int default 0,p_id uuid default null)
returns setof public.pf_seek_requests language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  perform public.pf_require_admin();
  return query select r.* from public.pf_seek_requests r
    where (p_status is null or r.status = p_status) and (p_id is null or r.id = p_id)
    order by r.created_at desc,r.id limit 50 offset greatest(p_offset,0);
end;
$$;
create function public.pf_admin_update_seek(p_id uuid,p_action text) returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pf_require_admin(); r public.pf_seek_requests;
begin
  select * into strict r from public.pf_seek_requests where id = p_id for update;
  if p_action = 'publish' and r.publication_consent_version is not null and r.removed_at is null and r.status <> 'done' then
    if r.approved_at is not null then return; end if;
    update public.pf_seek_requests set approved_at = clock_timestamp() where id = p_id;
  elsif p_action = 'remove' and r.publication_consent_version is not null then
    if r.removed_at is not null then return; end if;
    update public.pf_seek_requests set removed_at = clock_timestamp() where id = p_id;
  elsif p_action in ('new','contacted','searching','done') then
    if r.status = p_action then return; end if;
    update public.pf_seek_requests set status = p_action,
      removed_at = case when p_action = 'done' and r.publication_consent_version is not null then coalesce(r.removed_at,clock_timestamp()) else r.removed_at end where id = p_id;
  else
    raise exception 'invalid seek action' using errcode = '22023';
  end if;
  insert into public.pf_seek_audit(request_id,event,actor) values (p_id,p_action,actor);
end;
$$;
revoke all on function public.pf_seek_enabled(),public.pf_submit_seek(text,text[],int,int,text,text,text[],text,text,text,text),public.pf_public_seeks(),public.pf_admin_list_seeks(text,int,uuid),public.pf_admin_update_seek(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.pf_seek_enabled(),public.pf_submit_seek(text,text[],int,int,text,text,text[],text,text,text,text),public.pf_public_seeks() to anon, authenticated;
grant execute on function public.pf_admin_list_seeks(text,int,uuid),public.pf_admin_update_seek(uuid,text) to authenticated;

alter table public.pf_listing_requests add column seek_public_id uuid;
grant insert (seek_public_id) on public.pf_listing_requests to anon;
create function public.pf_check_seek_attribution() returns trigger language plpgsql
security definer set search_path = pg_catalog, public as $$
begin
  if new.seek_public_id is not null and not exists (
    select from public.pf_seek_requests r where r.public_id = new.seek_public_id
      and r.publication_consent_version is not null and r.status <> 'done' and r.removed_at is null
      and r.approved_at between statement_timestamp() - interval '30 days' and statement_timestamp()
  ) then new.seek_public_id := null; end if;
  return new;
end;
$$;
revoke all on function public.pf_check_seek_attribution() from public, anon, authenticated, service_role;
create trigger pf_check_seek_attribution before insert on public.pf_listing_requests
  for each row execute function public.pf_check_seek_attribution();
-- Extend the existing serialized, recipient-gated alert batch without a new schedule.
alter table public.pf_request_watch_events drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events add constraint pf_request_watch_events_event_kind_check
  check (event_kind in ('listing_request','member_withdrawal','site_inquiry','seek_request'));
create function public.pf_seek_record_watch_event() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare stamp timestamptz;
begin
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp = greatest(clock_timestamp(),last_stamp + interval '1 microsecond')
    where singleton returning last_stamp into stamp;
  insert into public.pf_request_watch_events(event_kind,event_at,source_id) values ('seek_request',stamp,new.id);
  return new;
end;
$$;
revoke all on function public.pf_seek_record_watch_event() from public, anon, authenticated, service_role;
create trigger pf_seek_watch after insert on public.pf_seek_requests for each row execute function public.pf_seek_record_watch_event();
alter function public.pf_request_watch_batch(timestamptz,timestamptz,text) rename to pf_request_watch_batch_before_seek;
revoke all on function public.pf_request_watch_batch_before_seek(timestamptz,timestamptz,text) from public, anon, authenticated, service_role;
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
  seek_count bigint := 0;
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
         when 'seek_request' then exists (select from public.pf_seek_requests r
                      where r.id = e.source_id and r.status = 'new')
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
      elsif event.event_kind = 'seek_request' then
        select true, pg_catalog.jsonb_build_object(
          'event_at',event.event_at,'kind',event.event_kind,'id',r.id,
          'transaction_type',r.transaction_type,'places',r.places,'budget_manwon',r.budget_manwon,
          'monthly_rent_manwon',r.monthly_rent_manwon,'rooms',r.rooms,'move_in',r.move_in
        ) into eligible,item from public.pf_seek_requests r
          where r.id = event.source_id and r.status = 'new' and r.created_at > p_content_since;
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
    elsif event.event_kind = 'seek_request' then
      seek_count := seek_count + 1;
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
    ) || case when seek_count > 0 then pg_catalog.jsonb_build_object('seek_request',seek_count) else '{}'::jsonb end
  );
end;
$$;
revoke all on function public.pf_request_watch_batch(timestamptz,timestamptz,text) from public, anon, authenticated, service_role;
grant execute on function public.pf_request_watch_batch(timestamptz,timestamptz,text) to service_role;
commit;
