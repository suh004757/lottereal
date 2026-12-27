-- Roll back 051 only before decisions are retained. Non-empty state fails closed.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_match_intro_states') is null
     or to_regprocedure('public.pf_admin_match_intro_page(text,integer)') is null
     or to_regprocedure('public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text)') is null
     or to_regprocedure('public.pf_match_intro_watch_page(text,integer)') is null
     or to_regprocedure('public.pf_match_intro_delete_target()') is null then
    raise exception 'rollback-051 stopped: match-intro objects are incomplete';
  end if;
end $$;
lock table public.pf_match_intro_states in share row exclusive mode;
do $$ begin
  if exists (select from public.pf_match_intro_states) then
    raise exception 'rollback-051 stopped: match-intro decisions exist';
  end if;
end $$;
drop function public.pf_match_intro_watch_page(text,integer);
drop function public.pf_admin_match_intro_action(uuid,text,uuid,text,integer,text,text);
drop function public.pf_admin_match_intro_page(text,integer);
drop trigger pf_match_intro_listing_delete on public.property_listings;
drop trigger pf_match_intro_listing_soft_delete on public.property_listings;
drop trigger pf_match_intro_request_delete on public.pf_listing_requests;
drop function public.pf_match_intro_delete_target();
drop table public.pf_match_intro_states;
commit;
