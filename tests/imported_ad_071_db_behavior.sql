-- Synthetic rows only; transaction rolls back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare actor uuid:='00000000-0000-4000-8000-000000000071';
  waiting uuid:='10000000-0000-4000-8000-000000000071';
  closing uuid:='20000000-0000-4000-8000-000000000071';
  conventional uuid:='40000000-0000-4000-8000-000000000071';
  orphan uuid:='50000000-0000-4000-8000-000000000071';
  expected timestamptz:=statement_timestamp(); today date:=public.pf_ad_seoul_day(statement_timestamp());
  listing uuid; closed_listing uuid; duplicate uuid; refreshed timestamptz;
  facts jsonb:='{"transaction_type":"월세","location":"잠실동 9999-1","building_dong":"101동","use":"아파트","area":59.9,"floor":7,"total_floors":20,"move_in":"즉시","rooms":3,"baths":2,"approved_on":"2008-09-30","parking":1,"parking_basis":"세대당","fee":10,"fee_basis":"정액 관리비","fee_unitemized":true,"direction":"남향","direction_basis":"거실 기준","deposit":10000,"rent":200}';
  audit_row public.pf_imported_ad_publications; public_row record; link uuid; close_link uuid; token text; close_token text; missing text;
begin
  insert into auth.users(id) values(actor);
  assert public.pf_ad_seoul_day('2026-12-28 14:59:59.999999+00')=date '2026-12-28';
  assert public.pf_ad_seoul_day('2026-12-28 15:00:00+00')=date '2026-12-29';
  insert into public.pf_imported_listings(id,source,source_ref,facts,unit_note,imported_at,updated_at)
    values(waiting,'직방','710001','{"address":"잠실동 9999-1","approved_on":"2007-01-01","description":"원문은 공개 금지"}','별채 A-071',expected,expected),
          (closing,'직방','710002',jsonb_build_object('address','잠실동 산 9999-1','source_expires_on',today),null,expected,expected),
          (conventional,'직방','710003','{"address":"잠실동 9999-2"}',null,expected,expected),
          (orphan,'직방','710004','{"address":"잠실동 9999-3"}',null,expected,expected);
  update public.pf_imported_listings set checks='[{"field":"fee","reason":"관리비를 다시 확인해 주세요."}]'
    where id=waiting;
  delete from public.building_register_cache where (bjdong_cd,plat_gb_cd,bun,ji)=('10100','0','9999','0001');
  insert into public.building_register_cache(bjdong_cd,plat_gb_cd,bun,ji,buildings,fetched_at) values
    ('10100','0','9999','0001','[{"dong":"102동","approvalDate":"2001-01-01"},{"dong":"101동","approvalDate":"2008-09-30"}]',statement_timestamp());
  insert into public.pf_imported_ad_trusted_fields(imported_listing_id,field,source,observed_at,selected_value,imported_updated_at)
    values(waiting,'area','register','2026-12-28 01:00+00','59.9',expected-interval '1 second'),
          (waiting,'floor','register','2026-12-28 01:00+00','8',expected);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"member"}}',true);
  set local role authenticated;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected); assert false,'normal member published';
  exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_renew_imported_ad(waiting,'710005',today,'{}',null); assert false,'normal member renewed';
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
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||jsonb_build_object('ad_ends_on',today),expected+interval '1 second'); assert false,'stale accepted';
  exception when sqlstate 'LR711' then assert sqlerrm='IMPORT_STALE'; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts,expected); assert false,'missing end accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_AD_END_REQUIRED'; end;
  begin perform public.pf_admin_publish_imported_ad(waiting,facts||jsonb_build_object('ad_ends_on',today+31),expected);
    assert false,'end beyond 30 days accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_AD_END_INVALID'; end;
  facts:=facts||jsonb_build_object('ad_ends_on',today+3);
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
  begin insert into public.property_listings(id,title,price,property_type,currency,address,city,district,images)
    values(waiting,'두 번째 편집기 매물',1,'매매','KRW','잠실동 9999-2','서울','송파구','{}'); assert false,'editor duplicated open ad';
  exception when unique_violation then null; end;
  set local role authenticated;
  begin perform public.admin_set_imported_listing(waiting,'posted',waiting); assert false,'editor re-linked published ad';
  exception when sqlstate 'LR067' then null; end;

  -- The old full-editor path wins under the same imported-row lock and remains accepted.
  reset role;
  insert into public.property_listings(id,title,description,price,property_type,currency,address,city,district,images)
    select id,'합성 시험 매물','합성 시험 설명',1,'매매','KRW','잠실동 9999-2','서울','송파구','{}'
      from unnest(array[conventional,orphan]) id;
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
  assert exists(select from public.property_listings where id=closed_listing),'last day hidden';
  assert exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing),'last day hidden from public view';
  assert not exists(select from public.property_listings where id in (conventional,orphan)),'unverified imported row leaked';
  assert public_row.imported_field_provenance->'fee'->>'source'='외부 광고';
  assert public_row.imported_field_provenance->'approved_on'->>'source'='국토교통부 건축물대장';
  assert not public_row.imported_field_provenance ?| array['area','floor'];
  assert public_row.legal_display->>'location'='잠실동 9999-1'
    and not public_row.legal_display ? 'building_dong';
  assert to_jsonb(public_row)::text !~* '(710001|A-071|2007-01-01|actor|staff|source_ref|"unit"|unit_note|unit_id|verified_by)';
  begin perform * from public.pf_imported_ad_publications; assert false,'anon audit read';
  exception when insufficient_privilege then null; end;
  reset role;

  update public.pf_imported_ad_publications set ad_ends_on=today+2 where listing_id=listing;
  set local role authenticated;
  assert exists(select from jsonb_array_elements(public.admin_list_imported_listings('open_ad_due')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  select (j->>'id')::uuid,j->>'token' into link,token from public.pf_admin_owner_check_issue(listing) j;
  select (j->>'id')::uuid,j->>'token' into close_link,close_token from public.pf_admin_owner_check_issue(closed_listing) j;
  reset role;
  update public.pf_imported_ad_publications set ad_ends_on=today-1 where listing_id=listing;
  assert (select closed_at is null from public.property_listings where id=listing),'expiry closed property';
  set local role anon;
  assert not exists(select from public.property_listings where id=listing),'expired ad leaked from property list';
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=listing),'expired ad leaked from public view';
  reset role;
  set local role authenticated;
  assert exists(select from jsonb_array_elements(public.admin_list_imported_listings('open_ad_due')->'rows') r
    where r->>'listing_id'=listing::text);
  refreshed:=public.pf_admin_renew_imported_ad(waiting,'710005',today+10,
    '{"deposit":11000,"rent":220,"move_in":"2030-01-01"}',audit_row.ad_checked_at);
  begin perform public.pf_admin_renew_imported_ad(waiting,'710006',today+10,
    '{"deposit":10000,"rent":230,"move_in":"즉시"}',audit_row.ad_checked_at); assert false,'stale renewal accepted';
  exception when sqlstate 'LR711' then assert sqlerrm='IMPORT_AD_CHECK_STALE'; end;
  reset role;
  assert (select published_facts=audit_row.published_facts and published_at=audit_row.published_at
    and current_ad_ref='710005' and ad_checked_at=refreshed from public.pf_imported_ad_publications where listing_id=listing);
  assert (select actor_id=actor and (old_values->'terms'->>'rent')::int=200 and (new_values->'terms'->>'rent')::int=220
    from public.pf_imported_ad_renewals where imported_listing_id=waiting);
  set local role anon;
  assert (select price=220 and monthly_rent=220 from public.property_listings where id=listing);
  assert (select legal_display @> '{"deposit":11000,"rent":220,"move_in":"2030-01-01"}'
    and to_jsonb(v)::text !~ '710005' from public.pf_public_listing_verifications_h1 v where listing_id=listing);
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
  update public.property_listings set price=210,deposit=10000,monthly_rent=210 where id=listing;
  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,transaction_type,legal_display,verification_evidence,verified_by)
    values(listing,'owner_listed','전화','월세',(facts-array['transaction_type','building_dong','ad_ends_on'])||'{"rent":210}', '{}',actor);
  update public.pf_imported_ad_publications set ad_ends_on=today-1 where listing_id=listing;
  set local role authenticated;
  assert public.pf_admin_owner_check_review(link,2,'apply_price');
  reset role;
  set local role anon;
  select * into strict public_row from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert public_row.publication_stage='owner_confirmed' and public_row.legal_display->>'rent'='210';
  assert exists(select from public.property_listings where id=listing),'staff verified listing hidden';
  reset role;

  set local role authenticated;
  assert not exists(select from jsonb_array_elements(public.admin_list_imported_listings('posted')->'rows') r
    where r->>'listing_id'=listing::text and r->>'open_ad_due'='true');
  reset role;
  assert (select stage='withdrawn' from public.pf_imported_ad_publications where listing_id=closed_listing);
  set local role anon;
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing);
  reset role;
  set local role authenticated;
  perform public.admin_set_listing_closed(closed_listing,false);
  reset role;
  set local role anon;
  assert exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing and publication_stage='ad_unconfirmed');
  reset role;
  set local role authenticated;
  perform public.admin_set_listing_closed(closed_listing,true);
  reset role;
  update public.pf_imported_ad_publications set ad_ends_on=today-1 where listing_id=closed_listing;
  set local role authenticated;
  perform public.admin_set_listing_closed(closed_listing,false);
  reset role;
  set local role anon;
  assert not exists(select from public.property_listings where id=closed_listing),'expired ad leaked on reopen';
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing);
  reset role;
  -- An admin can open the expired home, but never without its recheck label.
  set local role authenticated;
  assert exists(select from public.property_listings where id=closed_listing);
  assert exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing and tier='ad_unconfirmed'),'admin sees expired ad without label';
  reset role;
  -- Withdrawn without any confirmation stays hidden; a confirmed home moved to the main site does not.
  insert into public.pf_listing_verifications(listing_id,tier,note,verified_by) values(closed_listing,'withdrawn','합성 시험',actor);
  set local role anon;
  assert not exists(select from public.property_listings where id=closed_listing),'unconfirmed ad leaked after withdrawal';
  reset role;
  insert into public.pf_listing_verifications(listing_id,tier,intake_channel,landlord_consent_confirmed,listing_scope,note,verified_by,transaction_type,legal_display,verification_evidence)
    select closed_listing,'owner_listed','전화',true,'exclusive','합성 시험',actor,transaction_type,legal_display,'{}'
      from public.pf_listing_verifications where listing_id=closed_listing and tier='ad_unconfirmed' limit 1;
  insert into public.pf_listing_verifications(listing_id,tier,note,verified_by) values(closed_listing,'withdrawn','합성 시험',actor);
  set local role anon;
  assert exists(select from public.property_listings where id=closed_listing),'confirmed home lost when moved to the main site';
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=closed_listing);
  reset role;
end $$;
rollback;
