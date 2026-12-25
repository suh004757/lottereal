-- Remove only the private watcher fence. Source requests and members are untouched.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_request_watch_clock') is null
     or to_regclass('public.pf_request_watch_events') is null
     or to_regprocedure('public.pf_request_watch_counts(timestamp with time zone)') is null
     or to_regprocedure('public.pf_record_request_watch_event()') is null then
    raise exception 'rollback-043 stopped: watcher objects are incomplete';
  end if;
end $$;

drop trigger pf_members_withdrawal_watch_event on public.pf_members;
drop trigger pf_listing_requests_watch_event on public.pf_listing_requests;
drop function public.pf_request_watch_counts(timestamptz);
drop function public.pf_record_request_watch_event();
drop table public.pf_request_watch_events;
drop table public.pf_request_watch_clock;
commit;
