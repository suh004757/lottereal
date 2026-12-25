-- Remove 047 content batches while preserving the 043 count-watch timeline.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regprocedure('public.pf_request_watch_batch(timestamp with time zone,timestamp with time zone,text)') is null
     or to_regprocedure('public.alert_watch_connections()') is null
     or to_regprocedure('public.alert_watch_disconnect(text,timestamp with time zone)') is null
     or not exists (
       select from pg_catalog.pg_attribute
        where attrelid = 'public.pf_request_watch_events'::regclass
          and attname = 'source_id' and not attisdropped
     )
     or not exists (
       select from pg_catalog.pg_trigger
        where tgrelid = 'public.inquiries'::regclass
          and tgname = 'inquiries_request_watch_event' and not tgisinternal
     ) then
    raise exception 'rollback-047 stopped: content-watch objects are incomplete';
  end if;
end $$;

lock table public.pf_listing_requests, public.pf_members, public.inquiries,
  public.pf_request_watch_events in share row exclusive mode;
select pg_catalog.pg_advisory_xact_lock(43043, 1);

drop function public.pf_request_watch_batch(timestamptz,timestamptz,text);
drop function public.alert_watch_disconnect(text,timestamptz);
drop function public.alert_watch_connections();
drop trigger inquiries_request_watch_event on public.inquiries;

-- The 043 check cannot accept site_inquiry. Remove only 047's site-watch
-- metadata; listing/member events and their timestamps remain continuous.
delete from public.pf_request_watch_events where event_kind = 'site_inquiry';

create or replace function public.pf_record_request_watch_event() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  kind text;
  stamp timestamptz;
begin
  if tg_table_name = 'pf_listing_requests' then
    if new.status <> 'new' then return new; end if;
    kind := 'listing_request';
  elsif tg_table_name = 'pf_members' then
    if old.deletion_requested_at is not null or new.deletion_requested_at is null then return new; end if;
    kind := 'member_withdrawal';
  else
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(43043, 1);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton
   returning last_stamp into stamp;
  insert into public.pf_request_watch_events(event_kind, event_at) values (kind, stamp);
  return new;
end;
$$;
revoke all on function public.pf_record_request_watch_event()
  from public, anon, authenticated, service_role;

alter table public.pf_request_watch_events
  drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events
  add constraint pf_request_watch_events_event_kind_check
  check (event_kind in ('listing_request', 'member_withdrawal'));
alter table public.pf_request_watch_events drop column source_id;

commit;