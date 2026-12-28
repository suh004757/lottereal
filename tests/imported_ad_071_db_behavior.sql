-- Synthetic rows only; transaction rolls back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000071';
  waiting uuid:='10000000-0000-4000-8000-000000000071';
  closing uuid:='20000000-0000-4000-8000-000000000071';
  expected timestamptz:='2026-12-29 01:00:00+00'; listing uuid; closed_listing uuid; duplicate uuid;
  facts jsonb:='{"transaction_type":"월세","location":"서울 송파구 잠실동 9999-1","use":"아파트","area":59.9,"floor":7,"total_floors":20,"move_in":"즉시","rooms":3,"baths":2,"approved_on":"2008-09-30","parking":1,"parking_basis":"세대당","fee":10,"fee_basis":"정액 관리비","fee_unitemized":true,"direction":"남향","direction_basis":"거실 기준","deposit":10000,"rent":200}';
  audit_row public.pf_imported_ad_publications; public_row record; link uuid:=gen_random_uuid(); missing text;
begin
  facts:=facts||'{"field_provenance":{"fee":"review","area":"register"}}'::jsonb;
  insert into auth.users(id) values(actor);
  insert into public.pf_imported_listings(id,source_ref,facts,unit_note,imported_at,updated_at)
    values(waiting,'710001','{"description":"원문은 공개 금지"}','301호','2026-12-28 02:00+00',expected),
          (closing,'710002','{}',null,'2026-12-28 03:00+00',expected);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"member"}}',true);
  set local role authenticated;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected); assert false,'normal member published';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected); assert false,'anon published';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected); assert false,'service role published';
  exception when insufficient_privilege then null; end;
  reset role;

  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  set local role authenticated;
  begin perform public.pf_admin_publish_imported_ad(gen_random_uuid(),facts,expected); assert false,'missing accepted';
  exception when no_data_found then assert sqlerrm='IMPORT_NOT_FOUND'; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected+interval '1 second'); assert false,'stale accepted';
  exception when sqlstate 'LR711' then assert sqlerrm='IMPORT_STALE'; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{floor}','21'),expected); assert false,'floor accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts-array['area','rooms'],expected); assert false,'missing fields accepted';
  exception when invalid_parameter_value then
    get stacked diagnostics missing=pg_exception_detail;
    assert missing::jsonb @> '["area","rooms"]'::jsonb; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{location}','"서울 송파구 잠실동 9999-1 301호"'),expected); assert false,'unit location accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||'{"description":"광고 원문"}',expected); assert false,'description accepted';
  exception when invalid_parameter_value then null; end;
  listing:=public.pf_admin_publish_imported_ad(waiting,facts,expected);
  duplicate:=public.pf_admin_publish_imported_ad(waiting,facts-'fee_unitemized',expected);
  assert duplicate=listing,'exact duplicate did not return existing listing';
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{rent}','201'),expected); assert false,'changed duplicate accepted';
  exception when sqlstate 'LR071' then null; end;
  closed_listing:=public.pf_admin_publish_imported_ad(closing,facts,expected);
  reset role;

  select * into strict audit_row from public.pf_imported_ad_publications where listing_id=listing;
  assert audit_row.reason='외부 광고를 옮김, 집주인 재확인 전' and audit_row.actor_id=actor
    and audit_row.published_at is not null and audit_row.stage='ad_unconfirmed';
  assert (select status='posted' and listing_id=listing from public.pf_imported_listings where id=waiting);
  assert (select title='서울 송파구 잠실동 9999-1 아파트 월세'
    and description !~ '(원문|301호|710001)' and description like '%비목별 금액을 확인할 수 없음%'
    and images='{}' and price=200 and deposit=10000 and monthly_rent=200
    from public.property_listings where id=listing);
  assert (select tier='ad_unconfirmed' and intake_channel is null and verification_evidence->>'owner_confirmation'='not_confirmed'
    from public.pf_listing_verifications where listing_id=listing);

  set local role anon;
  select * into strict public_row from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert public_row.publication_stage='ad_unconfirmed';
  assert public_row.imported_field_provenance->'fee'->>'source'='외부 광고';
  assert public_row.imported_field_provenance->'area'->>'source'='국토교통부 건축물대장';
  assert to_jsonb(public_row)::text !~* '(710001|301호|actor|staff|source_ref|"unit"|unit_note|unit_id|verified_by)';
  begin perform * from public.pf_imported_ad_publications; assert false,'anon audit read';
  exception when insufficient_privilege then null; end;
  reset role;

  update public.pf_imported_ad_publications set published_at=statement_timestamp()-interval '168 hours' where listing_id=listing;
  set local role authenticated;
  assert exists(select from jsonb_array_elements(public.admin_list_imported_listings('posted')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  reset role;
  insert into public.pf_owner_check_links(id,listing_id) values(link,listing);
  insert into public.pf_owner_check_responses(link_id,response_no) values(link,1);
  insert into public.pf_owner_confirmations(listing_id,link_id,response_no,confirmed_at)
    values(listing,link,1,'2026-12-29 02:00+00');
  assert (select stage='owner_confirmed' and owner_confirmed_at='2026-12-29 02:00+00'
    from public.pf_imported_ad_publications where listing_id=listing);
  assert (select tier='owner_listed' and verification_evidence->'owner_confirmation'->>'channel'='owner_check'
    from public.pf_listing_verifications where listing_id=listing);
  set local role anon;
  select * into strict public_row from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert public_row.publication_stage='owner_confirmed'
    and public_row.imported_field_provenance->'fee'->>'owner_confirmed_on'='2026-12-29';
  reset role;

  set local role authenticated;
  assert not exists(select from jsonb_array_elements(public.admin_list_imported_listings('posted')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  reset role;
  update public.property_listings set closed_at=clock_timestamp() where id=closed_listing;
  assert (select stage='withdrawn' from public.pf_imported_ad_publications where listing_id=closed_listing);
  set local role anon;
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing);
  reset role;
end $$;
rollback;
