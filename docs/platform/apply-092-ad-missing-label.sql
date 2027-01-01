-- An ad that left the portal's list stays public, but says a broker must check it again.
-- Derived from the sync record: it clears by itself once the ad is seen or renewed.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
create or replace view public.pf_public_listing_verifications_h1 with (security_barrier=true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    case when v.tier='ad_unconfirmed' then '{}'::jsonb else coalesce((select jsonb_object_agg(e.field,jsonb_build_object(
      'source','국토교통부 건축물대장','checked_on',(e.checked_at at time zone 'Asia/Seoul')::date))
      from public.pf_listing_official_field_evidence e
      where e.verification_id=v.id and e.verified_location=v.legal_display->>'location'
        and e.listing_address is not distinct from (select p.address from public.property_listings p where p.id=v.listing_id)
        and e.official_value=v.legal_display->e.field
        and (e.field<>'parking' or v.legal_display->>'parking_basis'='건축물대장상 총')),'{}'::jsonb) end as official_field_evidence,
    case when v.tier in ('owner_listed','site_visit','tenant_listed') and pub.listing_id is not null then 'owner_confirmed'
      -- The newest full ad list did not contain this ad, and nobody has seen or renewed it since.
      when v.tier='ad_unconfirmed' and pub.stage='ad_unconfirmed' and exists(select 1 from public.pf_ad_sync_runs r
        cross join lateral jsonb_array_elements(r.result->'items') i(j)
        where r.observed_at>pub.ad_checked_at and i.j->'kinds' ? 'missing' and i.j->>'ref'=pub.current_ad_ref) then 'ad_missing'
      else pub.stage end as publication_stage,
    coalesce((select jsonb_object_agg(fp.field,jsonb_strip_nulls(jsonb_build_object(
      'source',case fp.source when 'register' then '국토교통부 건축물대장' else '외부 광고' end,
      'observed_on',(fp.observed_at at time zone 'Asia/Seoul')::date,
      'owner_confirmed_on',(case when v.tier in ('owner_listed','site_visit')
        then v.verified_at else pub.owner_confirmed_at end at time zone 'Asia/Seoul')::date)) order by fp.field)
      from public.pf_imported_ad_field_provenance fp
      where fp.imported_listing_id=pub.imported_listing_id and pub.verification_id=v.id),'{}'::jsonb) as imported_field_provenance
  from public.pf_listing_verifications v
  left join public.pf_imported_ad_publications pub on pub.listing_id=v.listing_id
  where public.pf_verification_is_visible(v.id,v.listing_id)
    -- Admins can still open an expired home, so its recheck label must come with it.
    and (public.pf_imported_ad_public_visible(v.listing_id) or (v.tier='ad_unconfirmed'
      and current_setting('role',true)='authenticated' and auth.uid() is not null and coalesce(auth.jwt()->'app_metadata'->>'role'='admin',false)))
    and (pub.listing_id is null or exists(select from public.property_listings p where p.id=v.listing_id and p.admin_deleted_at is null))
    and (v.transaction_type is distinct from '단기임대' or (
      v.tier='ad_unconfirmed' and v.intake_channel is null and pub.listing_id is null
      and not exists(select 1 from public.pf_imported_listings i where i.listing_id=v.listing_id or (i.id=v.listing_id and i.listing_id is null))
      and public.pf_h1_short_stay_display_valid(v.legal_display)
      and exists(select 1 from public.property_listings p where p.id=v.listing_id
        and p.property_type='단기임대' and p.closed_at is null and p.admin_deleted_at is null)))
    and coalesce(v.legal_display->>'location','') !~ '[0-9][[:space:]]*호($|실|[^가-힣])';
commit;
