-- Synthetic only. The runner loads this before attempting the guarded rollback.
begin;
insert into public.property_listings(id,title,property_type,closed_at,admin_deleted_at) values
 ('db000000-0000-4000-8000-000000000083','가상 주택','단기임대',null,null);
insert into public.pf_listing_verifications(id,listing_id,tier,transaction_type,legal_display,verification_evidence,verified_by) values
 ('db000000-0000-4000-8000-000000000084','db000000-0000-4000-8000-000000000083','ad_unconfirmed','단기임대',
 '{"location":"가상동 1","use":"다세대주택","area":42,"floor":2,"total_floors":4,"move_in":"2030-02-28","rooms":2,"baths":1,"approved_on":"2005-01-02","parking":1,"parking_basis":null,"direction":"남향","direction_basis":"거실","weekly_rent":47.0001,"weekly_fee":8,"deposit":21,"cleaning_fee":12,"minimum_weeks":2,"weekly_fee_items":{"인터넷·TV":3,"공용부 청소":5}}','{}','db000000-0000-4000-8000-000000000085');
commit;
begin;
set local role anon;
do $$ begin
  assert exists(select 1 from public.pf_public_listing_verifications_h1 where listing_id='db000000-0000-4000-8000-000000000083' and tier='ad_unconfirmed' and publication_stage is null);
end $$;
reset role;
update public.pf_visit_config set enabled=true where singleton;
set local role anon;
do $$
declare receipt jsonb; status jsonb;
begin
  receipt:=public.pf_submit_visit_with_status('db000000-0000-4000-8000-000000000083',
    array[(statement_timestamp() at time zone 'Asia/Seoul')::date+1],array['morning'],'01000000083','visit-074-v1');
  status:=public.pf_visit_status_read(receipt->>'token');
  assert status->>'transaction_type'='단기임대';
  assert status->>'amount'='470001';
  assert status->'monthly'='null'::jsonb;
end $$;
reset role;
do $$ declare offer jsonb:=public.pf_visit_offer('db000000-0000-4000-8000-000000000083'); begin
  assert offer->>'transaction_type'='단기임대';
  assert offer->>'amount'='470001';
  assert offer->'monthly'='null'::jsonb;
end $$;
update public.pf_listing_verifications set legal_display=legal_display||'{"rent":47}' where id='db000000-0000-4000-8000-000000000084';
set local role anon;
do $$ begin
  assert not exists(select 1 from public.pf_public_listing_verifications_h1 where listing_id='db000000-0000-4000-8000-000000000083');
end $$;
rollback;
begin;
update public.property_listings set closed_at=clock_timestamp() where id='db000000-0000-4000-8000-000000000083';
set local role anon;
do $$ begin
  assert not exists(select 1 from public.pf_public_listing_verifications_h1 where listing_id='db000000-0000-4000-8000-000000000083');
end $$;
rollback;
