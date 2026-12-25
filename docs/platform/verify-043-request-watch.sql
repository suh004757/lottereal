-- Run after apply-043-request-watch.sql. Synthetic writes are rolled back.
begin;
set local statement_timeout = '30s';

do $$
begin
  if has_table_privilege('service_role', 'public.pf_request_watch_events', 'select')
     or has_table_privilege('service_role', 'public.pf_request_watch_clock', 'select')
     or has_table_privilege('anon', 'public.pf_request_watch_events', 'select')
     or has_table_privilege('authenticated', 'public.pf_request_watch_events', 'select') then
    raise exception '043 private table grant leaked';
  end if;
  if not has_function_privilege('service_role', 'public.pf_request_watch_counts(timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.pf_request_watch_counts(timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.pf_request_watch_counts(timestamptz)', 'execute') then
    raise exception '043 RPC execute grants differ';
  end if;
  if not exists (select from pg_trigger where tgrelid='public.pf_listing_requests'::regclass
                 and tgname='pf_listing_requests_watch_event' and tgenabled='O')
     or not exists (select from pg_trigger where tgrelid='public.pf_members'::regclass
                    and tgname='pf_members_withdrawal_watch_event' and tgenabled='O') then
    raise exception '043 source trigger missing';
  end if;
end $$;

-- Prove count/fence behavior without exposing or storing a source-row identifier.
do $$
declare
  start_at timestamptz;
  finish_at timestamptz;
  listings bigint;
  withdrawals bigint;
begin
  select last_stamp into start_at from public.pf_request_watch_clock where singleton;
  perform pg_advisory_xact_lock(43043, 1);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton returning last_stamp into finish_at;
  insert into public.pf_request_watch_events(event_kind,event_at)
    values ('listing_request',finish_at);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton returning last_stamp into finish_at;
  insert into public.pf_request_watch_events(event_kind,event_at)
    values ('member_withdrawal',finish_at);

  select listing_count, withdrawal_count, fence_at
    into listings, withdrawals, finish_at
    from public.pf_request_watch_counts(start_at);
  if listings <> 1 or withdrawals <> 1 or finish_at <= start_at then
    raise exception '043 count/fence verification failed';
  end if;
end $$;

-- The RPC result schema contains only counts and timestamps.
do $$
begin
  if (select array_agg(a.name order by a.ordinal)
        from pg_proc p,
             unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, ordinal)
       where p.oid='public.pf_request_watch_counts(timestamptz)'::regprocedure
         and a.mode = 't')
     is distinct from array['listing_count','withdrawal_count','fence_at','observed_at'] then
    raise exception '043 RPC result shape differs';
  end if;
end $$;

rollback;
select '043 request watch verify: ok' as result;
