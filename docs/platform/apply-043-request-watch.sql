-- 043: metadata-only event fence for the private request watcher.
-- SQL Editor only. Apply once after M1/040; the second apply is rejected.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_listing_requests') is null
     or to_regclass('public.pf_members') is null then
    raise exception '043 prerequisite missing';
  end if;
  if to_regclass('public.pf_request_watch_clock') is not null
     or to_regclass('public.pf_request_watch_events') is not null
     or to_regprocedure('public.pf_request_watch_counts(timestamp with time zone)') is not null
     or to_regprocedure('public.pf_record_request_watch_event()') is not null then
    raise exception '043 already or partially applied';
  end if;
end $$;

-- Block request arrivals only for the short backfill/trigger-install window.
lock table public.pf_listing_requests, public.pf_members in share row exclusive mode;

create table public.pf_request_watch_clock (
  singleton boolean primary key default true check (singleton),
  last_stamp timestamptz not null
);
create table public.pf_request_watch_events (
  id bigint generated always as identity primary key,
  event_kind text not null check (event_kind in ('listing_request', 'member_withdrawal')),
  event_at timestamptz not null unique
);

alter table public.pf_request_watch_clock enable row level security;
alter table public.pf_request_watch_events enable row level security;
revoke all on table public.pf_request_watch_clock, public.pf_request_watch_events
  from public, anon, authenticated, service_role;
revoke all on sequence public.pf_request_watch_events_id_seq
  from public, anon, authenticated, service_role;

insert into public.pf_request_watch_clock(singleton, last_stamp)
values (true, clock_timestamp());

-- Existing still-unhandled work is deliberately visible on the first watcher run.
with pending(kind) as (
  select 'listing_request'::text from public.pf_listing_requests where status in ('new', 'reviewing')
  union all
  select 'member_withdrawal'::text from public.pf_members where deletion_requested_at is not null
), numbered as (
  select kind, row_number() over (order by kind) as position from pending
), base as (
  update public.pf_request_watch_clock
     set last_stamp = last_stamp + (select count(*) from numbered) * interval '1 microsecond'
   where singleton
   returning last_stamp
)
insert into public.pf_request_watch_events(event_kind, event_at)
select n.kind, b.last_stamp - ((select count(*) from numbered) - n.position) * interval '1 microsecond'
from numbered n cross join base b;

create function public.pf_record_request_watch_event() returns trigger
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

  -- The same transaction lock is used by the reader. Every committed event gets
  -- a strictly increasing database timestamp, even if the wall clock moves back.
  perform pg_advisory_xact_lock(43043, 1);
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

create trigger pf_listing_requests_watch_event
after insert on public.pf_listing_requests
for each row execute function public.pf_record_request_watch_event();
create trigger pf_members_withdrawal_watch_event
after update of deletion_requested_at on public.pf_members
for each row execute function public.pf_record_request_watch_event();

create function public.pf_request_watch_counts(since timestamptz)
returns table (
  listing_count bigint,
  withdrawal_count bigint,
  fence_at timestamptz,
  observed_at timestamptz
)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare
  fence timestamptz;
  observed timestamptz;
begin
  if since is null then
    raise exception 'watch cursor required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(43043, 1);
  observed := clock_timestamp();
  update public.pf_request_watch_clock
     set last_stamp = greatest(observed, last_stamp + interval '1 microsecond')
   where singleton
   returning last_stamp into fence;
  if since > fence then
    raise exception 'watch cursor is ahead of database fence' using errcode = '22023';
  end if;

  return query
  select count(*) filter (where e.event_kind = 'listing_request'),
         count(*) filter (where e.event_kind = 'member_withdrawal'),
         fence,
         observed
    from public.pf_request_watch_events e
   where e.event_at > since and e.event_at <= fence;
end;
$$;
revoke all on function public.pf_request_watch_counts(timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_request_watch_counts(timestamptz) to service_role;

commit;
