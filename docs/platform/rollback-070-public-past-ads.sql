-- Remove 070 RPCs but retain private visibility choices for a later reapply.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
drop function if exists public.pf_admin_set_past_ad_hidden(uuid,boolean,text);
drop function if exists public.pf_admin_past_ads();
drop function if exists public.pf_public_past_ads();
drop function if exists public.pf_past_ad_active_groups();
drop function if exists public.pf_past_ad_active_excluded(uuid);
drop function if exists public.pf_past_ad_visibility_version(uuid);
drop function if exists public.pf_past_ad_address_key(text);
-- The 069 public function ignores hidden choices, so it stays closed after rollback.
revoke all on function public.pf_public_brokered_homes() from public,anon,authenticated,service_role;
-- pf_past_ad_visibility deliberately remains FORCE RLS with no client grants.
commit;
