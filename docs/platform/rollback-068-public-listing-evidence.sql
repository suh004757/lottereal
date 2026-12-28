begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
-- Policies depend on this view, so it is replaced in place. The column stays, always empty.
create or replace view public.pf_public_listing_verifications_h1 with (security_barrier = true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    '{}'::jsonb as official_field_evidence
  from public.pf_listing_verifications v
  where public.pf_verification_is_visible(v.id,v.listing_id)
    and coalesce(v.legal_display->>'location','') !~ '[0-9][[:space:]]*호($|실|[^가-힣])';
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;
drop trigger pf_listing_official_evidence_capture on public.pf_listing_verifications;
drop function public.pf_capture_listing_official_evidence();
-- Keep prior evidence private so it remains available after reapplying.
commit;