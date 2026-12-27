-- 052 rollback removes only owner-check state. It never changes public/staff freshness.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
lock table public.property_listings, public.pf_listing_verifications,
  public.pf_owner_check_links, public.pf_owner_check_responses,
  public.pf_owner_confirmations in access exclusive mode;
drop trigger pf_owner_check_withdrawn_revoke on public.pf_listing_verifications;
drop trigger pf_owner_check_listing_revoke on public.property_listings;
drop function public.pf_owner_check_revoke_withdrawn();
drop function public.pf_owner_check_revoke_listing();
drop function public.pf_admin_owner_check_review(uuid,int,text);
drop function public.pf_admin_owner_check_list();
drop function public.pf_admin_owner_check_sent(uuid);
drop function public.pf_admin_owner_check_cancel(uuid);
drop function public.pf_admin_owner_check_issue(uuid);
drop function public.pf_owner_check_answer(text,text,int,int);
drop function public.pf_owner_check_read(text);
drop function public.pf_owner_check_enabled();
drop function public.pf_owner_check_listing_payload(uuid);
drop table public.pf_owner_confirmations;
drop table public.pf_owner_check_responses;
drop table public.pf_owner_check_links;
drop table public.pf_owner_check_config;
commit;
