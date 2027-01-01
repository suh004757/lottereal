-- The stored key, its log entries and the pg_net extension stay. Remove the key in the vault by hand when it is no longer wanted.
begin;
drop trigger pf_messenger_wake on public.pf_request_watch_events;
drop function public.pf_messenger_wake(), public.messenger_alerted(text,text,bigint,boolean), public.messenger_alerts(text),
  public.pf_admin_messenger_key(text), public.messenger_key();
alter table public.pf_messenger_links drop column busy_until, drop column alerted_to;
drop function public.pf_latest_watch_event();
notify pgrst,'reload schema';
commit;
