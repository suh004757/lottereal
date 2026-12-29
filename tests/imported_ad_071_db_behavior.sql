-- Synthetic rows only; transaction rolls back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000071';
  waiting uuid:='10000000-0000-4000-8000-000000000071';
  closing uuid:='20000000-0000-4000-8000-000000000071';
  conventional uuid:='40000000-0000-4000-8000-000000000071';
  orphan uuid:='50000000-0000-4000-8000-000000000071';
  expected timestamptz:='2026-12-29 01:00:00+00'; listing uuid; closed_listing uuid; duplicate uuid;
  facts jsonb:='{"transaction_type":"월세","location":"잠실동 9999-1","building_dong":"101동","use":"아파트","area":59.9,"floor":7,"total_floors":20,"move_in":"즉시","rooms":3,"baths":2,"approved_on":"2008-09-30","parking":1,"parking_basis":"세대당","fee":10,"fee_basis":"정액 관리비","fee_unitemized":true,"direction":"남향","direction_basis":"거실 기준","deposit":10000,"rent":200}';
  audit_row public.pf_imported_ad_publications; public_row record; link uuid; close_link uuid; token text; close_token text; missing text;
begin
  insert into auth.users(id) values(actor);
  insert into public.pf_imported_listings(id,source_ref,facts,unit_note,imported_at,updated_at)
    values(waiting,'710001','{"address":"잠실동 9999-1","approved_on":"2007-01-01","description":"원문은 공개 금지"}','별채 A-071','2026-12-28 02:00+00',expected),
          (closing,'710002','{}',null,'2026-12-28 03:00+00',expected),
          (conventional,'710003','{}',null,'2026-12-28 04:00+00',expected),
          (orphan,'710004','{}',null,'2026-12-28 05:00+00',expected);
  update public.pf_imported_listings set checks='[{"field":"fee","reason":"관리비를 다시 확인해 주세요."}]'
    where id=waiting;
  insert into public.building_register_cache values
    ('10100','0','9999','0001','[{"dong":"102동","approvalDate":"2001-01-01"},{"dong":"101동","approvalDate":"2008-09-30"}]',statement_timestamp());
  insert into public.pf_imported_ad_trusted_fields(imported_listing_id,field,source,observed_at,selected_value,imported_updated_at)
    values(waiting,'area','register','2026-12-28 01:00+00','59.9',expected-interval '1 second'),
          (waiting,'floor','register','2026-12-28 01:00+00','8',expected);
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
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{location}','"서울 송파구 잠실동 9999-1"'),expected); assert false,'location prefix accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{location}','"잠실동 9999-1 단지"'),expected); assert false,'location suffix accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts-'building_dong',expected); assert false,'apartment without building accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{building_dong}','"101동 1203호"'),expected); assert false,'invalid building accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||'{"field_provenance":{"area":"register"}}',expected); assert false,'caller provenance accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||'{"description":"광고 원문"}',expected); assert false,'description accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||'{"direction_basis":"별채 A-071 방문"}',expected); assert false,'unit accepted in another field';
  exception when invalid_parameter_value then null; end;
  listing:=public.pf_admin_publish_imported_ad(waiting,facts,expected);
  duplicate:=public.pf_admin_publish_imported_ad(waiting,facts-'fee_unitemized',expected);
  assert duplicate=listing,'exact duplicate did not return existing listing';
  begin perform public.pf_admin_publish_imported_ad(waiting,jsonb_set(facts,'{rent}','201'),expected); assert false,'changed duplicate accepted';
  exception when sqlstate 'LR071' then null; end;
  closed_listing:=public.pf_admin_publish_imported_ad(closing,jsonb_set(facts,'{location}','"잠실동 산 9999-1"'),expected);
  assert listing=waiting and closed_listing=closing,'listing id is not deterministic';
  reset role;
  begin insert into public.property_listings(id,title) values(waiting,'두 번째 편집기 매물'); assert false,'editor duplicated open ad';
  exception when unique_violation then null; end;
  set local role authenticated;
  begin perform public.admin_set_imported_listing(waiting,'posted',waiting); assert false,'editor re-linked published ad';
  exception when sqlstate 'LR067' then null; end;

  -- The old full-editor path wins under the same imported-row lock and remains accepted.
  reset role;
  insert into public.property_listings(id,title) values(conventional,'기존 편집기 매물'),(orphan,'고아 공개 매물');
  set local role authenticated;
  perform public.admin_set_imported_listing(conventional,'posted',conventional);
  begin perform public.pf_admin_publish_imported_ad(conventional,facts,expected); assert false,'linked conventional row republished';
  exception when sqlstate 'LR067' then null; end;
  begin perform public.pf_admin_publish_imported_ad(orphan,facts,expected); assert false,'orphan listing id adopted or duplicated';
  exception when unique_violation then assert sqlerrm='IMPORT_LISTING_ID_CONFLICT'; end;
  reset role;

  select * into strict audit_row from public.pf_imported_ad_publications where listing_id=listing;
  assert audit_row.reason='외부 광고를 옮김, 집주인 재확인 전' and audit_row.actor_id=actor
    and audit_row.published_at is not null and audit_row.stage='ad_unconfirmed';
  assert (select status='posted' and listing_id=listing from public.pf_imported_listings where id=waiting);
  assert (select title='잠실동 아파트 월세'
    and description !~ '(원문|A-071|710001)' and description like '%비목별 금액을 확인할 수 없음%'
    and images='{}' and price=200 and deposit=10000 and monthly_rent=200
    from public.property_listings where id=listing);
  assert (select tier='ad_unconfirmed' and intake_channel is null and verification_evidence->>'owner_confirmation'='not_confirmed'
    from public.pf_listing_verifications where listing_id=listing);

  set local role anon;
  select * into strict public_row from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert public_row.publication_stage='ad_unconfirmed';
  assert public_row.imported_field_provenance->'fee'->>'source'='외부 광고';
  assert public_row.imported_field_provenance->'approved_on'->>'source'='국토교통부 건축물대장';
  assert not public_row.imported_field_provenance ?| array['area','floor'];
  assert public_row.legal_display->>'location'='잠실동 9999-1'
    and not public_row.legal_display ? 'building_dong';
  assert to_jsonb(public_row)::text !~* '(710001|A-071|2007-01-01|actor|staff|source_ref|"unit"|unit_note|unit_id|verified_by)';
  begin perform * from public.pf_imported_ad_publications; assert false,'anon audit read';
  exception when insufficient_privilege then null; end;
  reset role;

  update public.pf_imported_ad_publications set published_at=statement_timestamp()-interval '168 hours' where listing_id=listing;
  set local role authenticated;
  assert exists(select from jsonb_array_elements(public.admin_list_imported_listings('posted')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  select (j->>'id')::uuid,j->>'token' into link,token from public.pf_admin_owner_check_issue(listing) j;
  select (j->>'id')::uuid,j->>'token' into close_link,close_token from public.pf_admin_owner_check_issue(closed_listing) j;
  reset role;
  set local role anon;
  assert public.pf_owner_check_answer(token,'available',null,null)->>'answer'='available';
  assert public.pf_owner_check_answer(token,'price',10000,210)->>'answer'='price';
  assert public.pf_owner_check_answer(close_token,'closed',null,null)->>'answer'='closed';
  reset role;
  assert (select stage='ad_unconfirmed' and owner_confirmed_at is null
    from public.pf_imported_ad_publications where listing_id=listing);
  assert (select tier='ad_unconfirmed' and verification_evidence->>'owner_confirmation'='not_confirmed'
    from public.pf_listing_verifications where listing_id=listing);
  set local role authenticated;
  assert not public.pf_admin_owner_check_review(link,2,'apply_price');
  assert public.pf_admin_owner_check_review(close_link,1,'apply_closed');
  reset role;
  -- The staff editor writes both the property amount and a newer staff verification.
  update public.property_listings set price=210,monthly_rent=210 where id=listing;
  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,transaction_type,legal_display,verification_evidence,verified_by)
    values(listing,'owner_listed','전화','월세',(facts-array['transaction_type','building_dong'])||'{"rent":210}', '{}',actor);
  set local role authenticated;
  assert public.pf_admin_owner_check_review(link,2,'apply_price');
  reset role;
  set local role anon;
  select * into strict public_row from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert public_row.publication_stage='owner_confirmed' and public_row.legal_display->>'rent'='210';
  reset role;

  set local role authenticated;
  assert not exists(select from jsonb_array_elements(public.admin_list_imported_listings('posted')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  reset role;
  assert (select stage='withdrawn' from public.pf_imported_ad_publications where listing_id=closed_listing);
  set local role anon;
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing);
  reset role;
end $$;
rollback;
