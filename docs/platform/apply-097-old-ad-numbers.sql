-- Former ad numbers of homes that are public right now, so an old number still leads to its home.
-- Read only, one home per number. A number that ever pointed to two homes is left out.
begin;
create or replace view public.pf_public_listing_old_numbers with (security_barrier=true) as
  select r.source_ref as old_number, min(p.listing_id::text)::uuid as listing_id
  from public.pf_ad_sync_refs r
    join public.pf_imported_ad_publications p on p.imported_listing_id=r.imported_id
    join public.property_listings l on l.id=p.listing_id
  where r.source='직방' and r.source_ref ~ '^[0-9]{1,64}$'
    and l.closed_at is null and l.admin_deleted_at is null and public.pf_imported_ad_public_visible(l.id)
    and not exists(select 1 from public.pf_listing_numbers_072 n where n.listing_number=r.source_ref)
  group by r.source_ref having count(distinct p.listing_id)=1;
revoke all on public.pf_public_listing_old_numbers from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_old_numbers to anon,authenticated;
notify pgrst, 'reload schema';
commit;
