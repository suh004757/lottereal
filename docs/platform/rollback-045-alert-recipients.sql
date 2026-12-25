-- Remove 045 alert-recipient state. This deletes only alert integration metadata.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_alert_recipients') is null
     or to_regclass('public.pf_alert_work') is null
     or to_regprocedure('public.admin_alert_list()') is null
     or to_regprocedure('public.admin_alert_invite(text,text)') is null
     or to_regprocedure('public.admin_alert_stop(text)') is null
     or to_regprocedure('public.alert_submit(text,text)') is null
     or to_regprocedure('public.alert_cleanup()') is null
     or to_regprocedure('public.alert_next()') is null
     or to_regprocedure('public.alert_finish(text,uuid,text,boolean)') is null then
    raise exception 'rollback-045 stopped: alert-recipient objects are incomplete';
  end if;
end $$;

drop function public.alert_finish(text,uuid,text,boolean);
drop function public.alert_next();
drop function public.alert_cleanup();
drop function public.alert_submit(text,text);
drop function public.admin_alert_stop(text);
drop function public.admin_alert_invite(text,text);
drop function public.admin_alert_list();
drop table public.pf_alert_work;
drop table public.pf_alert_recipients;
commit;
