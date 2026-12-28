-- 060 checks. Run only on an isolated test database; fake fixtures are rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare first_id uuid; second_id uuid; listing uuid; result jsonb; before_facts jsonb;
  valid_one jsonb := '{"source":"직방","source_ref":"10001","facts":{"address":"가상검증동 1-1","use":"주택","transaction_type":"월세","price":null,"deposit":1000,"rent":50,"area":33.1,"floor":"3층","total_floors":"5층","rooms":"투룸","elevator":true,"fee":100000,"options":["냉장고","세탁기"],"title":"가짜 매물"},"unit_note":"비공개 호실 메모","checks":[{"field":"address","reason":"가짜 주소 확인 필요"}]}'::jsonb;
  valid_two jsonb := '{"source":"직방","source_ref":"10002","facts":{"address":"서울특별시 송파구 검증로 2","use":"오피스텔","transaction_type":"매매","price":50000,"fee":"확인 필요","options":"에어컨","description":"합성 데이터"}}'::jsonb;
begin
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_imported_listings'::regclass);
  assert not has_table_privilege('anon','public.pf_imported_listings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  assert not has_table_privilege('authenticated','public.pf_imported_listings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  assert not has_table_privilege('service_role','public.pf_imported_listings','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  assert not has_function_privilege('anon','public.admin_import_listings(jsonb)','EXECUTE');
  assert has_function_privilege('authenticated','public.admin_import_listings(jsonb)','EXECUTE');
  assert not has_function_privilege('service_role','public.admin_import_listings(jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_import_facts_valid(jsonb)','EXECUTE');
  assert not exists(select from public.pf_imported_listings), 'use an isolated test database';

  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  execute 'set local role authenticated';
  begin
    perform public.admin_import_listings(jsonb_build_array(valid_one));
    assert false, 'non-admin import allowed';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000060',true);
  perform set_config('request.jwt.claims','{"role":"authenticated","app_metadata":{"role":"admin"}}',true);
  execute 'set local role authenticated';
  result := public.admin_import_listings(jsonb_build_array(valid_one,valid_two));
  assert result = '{"inserted":2,"updated":0,"skipped":0}'::jsonb, result::text;
  result := public.admin_list_imported_listings('waiting',100,0);
  assert result->>'total'='2' and jsonb_array_length(result->'rows')=2;
  assert (result->'rows'->0) ?& array['id','source','source_ref','facts','unit_note','checks','status','listing_id','imported_at','updated_at','handled_by'];
  select (x->>'id')::uuid into first_id from jsonb_array_elements(result->'rows') x where x->>'source_ref'='10001';
  select (x->>'id')::uuid into second_id from jsonb_array_elements(result->'rows') x where x->>'source_ref'='10002';
  result := public.admin_list_imported_listings('waiting',0,0);
  assert result->'rows'='[]'::jsonb and result->>'total'='2';

  result := public.admin_import_listings(jsonb_build_array(jsonb_set(valid_one,'{facts,title}','"수정된 가짜 매물"')));
  assert result = '{"inserted":0,"updated":1,"skipped":0}'::jsonb, result::text;
  result := public.admin_list_imported_listings('waiting',100,0);
  assert (select x->'facts'->>'title' from jsonb_array_elements(result->'rows') x where x->>'id'=first_id::text)='수정된 가짜 매물';

  execute 'reset role';
  insert into public.property_listings(title) values ('확인용 매물') returning id into listing;
  execute 'set local role authenticated';
  perform public.admin_set_imported_listing(first_id,'posted',listing);
  perform public.admin_set_imported_listing(second_id,'skipped',null);
  result := public.admin_list_imported_listings(null,100,0);
  select x->'facts' into before_facts from jsonb_array_elements(result->'rows') x where x->>'id'=first_id::text;
  result := public.admin_import_listings(jsonb_build_array(valid_one,valid_two));
  assert result = '{"inserted":0,"updated":0,"skipped":2}'::jsonb, result::text;
  result := public.admin_list_imported_listings(null,100,0);
  assert result->>'total'='2' and jsonb_array_length(result->'rows')=2;
  assert (select x->'facts'=before_facts and x->>'status'='posted' and x->>'listing_id'=listing::text
    from jsonb_array_elements(result->'rows') x where x->>'id'=first_id::text);
  assert public.admin_list_imported_listings('waiting',0,0)->>'total'='0';
  perform public.admin_set_imported_listing(second_id,'waiting');
  assert public.admin_list_imported_listings('waiting',0,0)->>'total'='1';

  begin
    perform public.admin_set_imported_listing(first_id,'posted',null);
    assert false, 'posted accepted without listing';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  begin
    perform public.admin_import_listings(jsonb_build_array(valid_one || '{"unexpected":true}'::jsonb));
    assert false, 'unknown row key accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  begin
    perform public.admin_import_listings('[{"source":"직방","source_ref":"20001","facts":{"address":"서울 검증로 1","client_name":"가짜 고객"}}]'::jsonb);
    assert false, 'client name key accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  begin
    perform public.admin_import_listings('[{"source":"직방","source_ref":"20002","facts":{"address":"가상검증동 1-1","description":"연락 (０１０) ００００-００００"}}]'::jsonb);
    assert false, 'phone accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  begin
    perform public.admin_import_listings('[{"source":"직방","source_ref":"20003","facts":{"address":"서울 검증로 1 202호"}}]'::jsonb);
    assert false, 'unit-bearing address accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  begin
    perform public.admin_import_listings((select jsonb_agg(jsonb_build_object('source','직방','source_ref',n::text,
      'facts',jsonb_build_object('address','서울 검증로 '||n))) from generate_series(30001,30101) n));
    assert false, 'more than 100 rows accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  execute 'reset role';
end $$;
rollback;
