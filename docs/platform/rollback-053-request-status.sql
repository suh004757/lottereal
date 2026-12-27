-- 053 rollback removes only request-status credentials and self-end state.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_request_status_config') is null
     or to_regclass('public.pf_request_status_links') is null
     or to_regprocedure('public.pf_request_status_read(text)') is null
     or to_regprocedure('public.pf_request_status_set_ended(text,boolean)') is null
     or to_regprocedure('public.pf_admin_request_status_issue(text,uuid)') is null
     or to_regprocedure('public.pf_admin_request_status_cancel(text,uuid)') is null then
    raise exception 'rollback-053 stopped: request-status objects are incomplete';
  end if;
end $$;
lock table public.pf_seek_requests, public.pf_listing_requests,
  public.pf_match_intro_states, public.pf_request_status_links in access exclusive mode;

drop trigger pf_request_status_staff_reopen on public.pf_seek_requests;
drop trigger pf_request_status_match_guard on public.pf_match_intro_states;
drop function public.pf_request_status_staff_reopen();
drop function public.pf_request_status_guard_match();
drop function public.pf_request_status_set_ended(text,boolean);
drop function public.pf_request_status_read(text);
drop function public.pf_request_status_payload(text,uuid);
drop function public.pf_request_status_listing_site(uuid);
drop function public.pf_admin_request_status_cancel(text,uuid);
drop function public.pf_admin_request_status_issue(text,uuid);
drop function public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid);
drop function public.pf_submit_seek_with_status(text,text[],int,int,text,text,text[],text,text,text,text);
drop function public.pf_request_status_issue_internal(text,uuid,uuid);
drop function public.pf_request_status_enabled();
drop table public.pf_request_status_links;
drop table public.pf_request_status_config;
alter table public.pf_seek_requests drop column ended_by_self, drop column status_before_self_end;
commit;
