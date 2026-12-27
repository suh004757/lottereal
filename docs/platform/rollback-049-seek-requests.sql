-- Export retained requests under approved controls before dropping this stage.
begin;
set local lock_timeout = '2s';
lock table public.pf_seek_requests, public.pf_listing_requests in access exclusive mode;
drop function public.pf_request_watch_batch(timestamptz,timestamptz,text);
alter function public.pf_request_watch_batch_before_seek(timestamptz,timestamptz,text) rename to pf_request_watch_batch;
grant execute on function public.pf_request_watch_batch(timestamptz,timestamptz,text) to service_role;
delete from public.pf_request_watch_events where event_kind = 'seek_request';
alter table public.pf_request_watch_events drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events add constraint pf_request_watch_events_event_kind_check
  check (event_kind in ('listing_request','member_withdrawal','site_inquiry'));
drop trigger pf_seek_watch on public.pf_seek_requests;
drop function public.pf_seek_record_watch_event();
drop trigger pf_check_seek_attribution on public.pf_listing_requests;
drop function public.pf_check_seek_attribution();
alter table public.pf_listing_requests drop column seek_public_id;
drop function public.pf_admin_update_seek(uuid,text), public.pf_admin_list_seeks(text,int,uuid),
  public.pf_public_seeks(), public.pf_submit_seek(text,text[],int,int,text,text,text[],text,text,text,text), public.pf_seek_enabled();
drop table public.pf_seek_audit, public.pf_seek_requests, public.pf_seek_config;
drop function public.pf_seek_choices(text[]);
drop table public.pf_seek_places;
commit;
