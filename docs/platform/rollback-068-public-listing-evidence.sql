begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop view public.pf_public_listing_verifications_h1;
create view public.pf_public_listing_verifications_h1 with (security_barrier = true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method
  from public.pf_listing_verifications v
  where public.pf_verification_is_visible(v.id,v.listing_id);
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;
drop trigger pf_listing_official_evidence_capture on public.pf_listing_verifications;
drop function public.pf_capture_listing_official_evidence();
drop table public.pf_listing_official_field_evidence;
commit;