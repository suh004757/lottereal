-- Close the RPCs and stop creating alerts; retain all application rows.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
drop function if exists public.pf_submit_office_join(text,text,text,text,text,text,text);
drop function if exists public.pf_admin_list_office_joins(integer,boolean,boolean);
drop function if exists public.pf_admin_update_office_join(uuid,integer,text,text);
drop function if exists public.pf_admin_forget_office_join(uuid,integer);
drop function if exists public.pf_request_watch_batch_078(timestamptz,timestamptz,text);
drop trigger if exists pf_office_join_watch on public.pf_office_join_requests;
drop function if exists public.pf_office_join_watch();
-- Only discard anonymous notification events for this feature. Existing cursors
-- and all other event types are unchanged.
alter table public.pf_request_watch_events drop constraint pf_request_watch_events_event_kind_check;
delete from public.pf_request_watch_events where event_kind='office_join_request';
alter table public.pf_request_watch_events add constraint pf_request_watch_events_event_kind_check
  check(event_kind in ('listing_request','member_withdrawal','site_inquiry','seek_request','visit_request'));
notify pgrst,'reload schema';
commit;
