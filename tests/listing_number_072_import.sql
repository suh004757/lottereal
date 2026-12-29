-- Synthetic ad, source reference, renewal and receipts.
do $$
declare actor uuid:=gen_random_uuid(); ad uuid:=gen_random_uuid();
  stamp timestamptz:=clock_timestamp(); today date:=public.pf_ad_seoul_day(stamp);
  facts jsonb:='{"transaction_type":"월세","location":"잠실동 9999-1","use":"다세대","area":59.9,"floor":2,"total_floors":4,"move_in":"즉시","rooms":2,"baths":1,"approved_on":"2008-09-30","parking":1,"parking_basis":"건축물대장상 총","fee":10,"fee_basis":"정액 관리비","fee_unitemized":true,"direction":"남향","direction_basis":"거실 기준","deposit":10000,"rent":200}';
begin
  insert into auth.users(id) values(actor);
  insert into public.pf_imported_listings(id,source,source_ref,facts,unit_note,updated_at)
    values(ad,'직방','90000001','{"address":"잠실동 9999-1"}','시험용 비공개',stamp);
  insert into public.external_inquiry_receipts values
    ('zigbang','90000001','월세',stamp,'received',stamp+interval '1 day'),
    ('zigbang','90000002','월세',stamp,'received',stamp+interval '1 day');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  set local role authenticated;
  perform public.pf_admin_publish_imported_ad(ad,facts||jsonb_build_object('ad_ends_on',today+3),stamp);
  reset role;
  assert not exists(select from public.pf_listing_number_ledger where listing_id=ad);
  update public.pf_imported_ad_publications set current_ad_ref=null where listing_id=ad returning ad_checked_at into stamp;
  set local role anon;
  assert (select listing_number='90000001' and search_key='90000001' and is_imported from public.pf_public_listing_numbers where listing_id=ad);
  assert public.get_external_inquiry_activity()->'items' @> '[{"listing_number":"90000001"}]';
  assert jsonb_array_length(public.get_external_inquiry_activity()->'items')=1;
  reset role;
  set local role authenticated;
  perform public.pf_admin_renew_imported_ad(ad,'90000002',today+4,'{"deposit":11000,"rent":220,"move_in":"즉시"}',stamp);
  reset role;
  set local role anon;
  assert (select listing_number='90000002' from public.pf_public_listing_numbers where listing_id=ad);
  assert not exists(select from public.pf_public_listing_numbers where search_key='90000001');
  assert (public.get_external_inquiry_activity()::text not like '%90000001%');
  assert public.get_external_inquiry_activity()->'items' @> '[{"listing_number":"90000002"}]';
  reset role;
  update public.pf_imported_ad_publications set ad_ends_on=today-1 where listing_id=ad;
  set local role anon;
  assert not exists(select from public.pf_public_listing_numbers where listing_id=ad);
  assert jsonb_array_length(public.get_external_inquiry_activity()->'items')=0;
  assert public.get_external_inquiry_activity()->'summary'->>'total'='2';
  reset role;
end $$;
