-- Roll back 050 only before first use. History is retained by refusing non-empty rollback.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_portal_posting_history') is null
     or to_regprocedure('public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text)') is null
     or to_regprocedure('public.pf_portal_url_valid(text,text)') is null
     or to_regprocedure('public.admin_list_portal_postings(uuid)') is null
     or to_regprocedure('public.admin_save_portal_posting(uuid,text,text,text,text,boolean)') is null then
    raise exception 'rollback-050 stopped: portal-posting objects are incomplete';
  end if;
end $$;
lock table public.pf_portal_posting_history in share row exclusive mode;
do $$ begin
  if exists (select from public.pf_portal_posting_history) then
    raise exception 'rollback-050 stopped: portal-posting history exists';
  end if;
end $$;
drop function public.admin_save_portal_posting(uuid,text,text,text,text,boolean);
drop function public.admin_list_portal_postings(uuid);
drop table public.pf_portal_posting_history;
drop function public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text);
drop function public.pf_portal_url_valid(text,text);
commit;
