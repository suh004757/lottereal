-- Synthetic retained row and renewal, held only inside the test transaction.
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000171';
  item uuid:='30000000-0000-4000-8000-000000000071';
  stamp timestamptz:=statement_timestamp(); today date:=public.pf_ad_seoul_day(stamp);
  payload jsonb:='{"transaction_type":"전세","location":"잠실동 9998-1","use":"빌라","area":40,"floor":2,"total_floors":5,"move_in":"즉시","rooms":2,"baths":1,"approved_on":"2010-01-01","parking":1,"parking_basis":"세대당","fee":0,"fee_basis":"관리비 없음","direction":"동향","direction_basis":"거실 기준","deposit":50000}';
  checked timestamptz;
begin
  insert into auth.users(id) values(actor);
  insert into public.pf_imported_listings(id,source,source_ref,facts,updated_at)
    values(item,'직방','719999','{"address":"잠실동 9998-1"}',stamp);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'app_metadata',jsonb_build_object('role','admin'))::text,true);
  set local role authenticated;
  perform public.pf_admin_publish_imported_ad(item,payload||jsonb_build_object('ad_ends_on',today+2),stamp);
  reset role;
  select ad_checked_at into strict checked from public.pf_imported_ad_publications where listing_id=item;
  set local role authenticated;
  perform public.pf_admin_renew_imported_ad(item,'719998',today+3,'{"deposit":51000,"move_in":"즉시"}',checked);
  reset role;
  update public.pf_imported_ad_publications set ad_ends_on=today-1 where listing_id=item;
end $$;
create temp view ad_071_snapshot as
  select to_jsonb(a) publication,to_jsonb(l) listing,to_jsonb(v) verification,to_jsonb(r) renewal
  from public.pf_imported_ad_publications a
  join public.property_listings l on l.id=a.listing_id
  join public.pf_listing_verifications v on v.id=a.verification_id
  join public.pf_imported_ad_renewals r on r.imported_listing_id=a.imported_listing_id
  where a.imported_listing_id='30000000-0000-4000-8000-000000000071';
create temp table ad_071_before on commit drop as select * from ad_071_snapshot;
