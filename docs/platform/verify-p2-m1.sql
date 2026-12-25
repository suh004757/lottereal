-- 잠실살이 Phase 2 M1 합성 검증. 로컬 합성 Supabase 전용(psql). 모든 변경은 마지막에 ROLLBACK된다.
-- 실행: psql -U postgres -v ON_ERROR_STOP=1 -f verify-p2-m1.sql  → 마지막 줄 "P2-M1 verify: ok"
-- 가짜 사용자 UUID와 가짜 사무소만 쓴다. 실제 사무소·고객 정보를 넣지 않는다.
\set QUIET on
begin;

create function pg_temp.act_as(who text) returns void language plpgsql as $$
declare uid text := case who
  when 'admin' then '00000000-0000-4000-8000-00000000000a'
  when 'owner_a' then '00000000-0000-4000-8000-0000000000a1'
  when 'asst_a' then '00000000-0000-4000-8000-0000000000a2'
  when 'owner_b' then '00000000-0000-4000-8000-0000000000b1'
  when 'stranger' then '00000000-0000-4000-8000-0000000000c1' end;
begin
  perform set_config('role', 'none', true);
  if who = 'postgres' then
    perform set_config('request.jwt.claims', '', true);
  elsif who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('role', 'anon', true);
  elsif who = 'service' then
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform set_config('role', 'service_role', true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated',
      'app_metadata', json_build_object('role', case when who = 'admin' then 'admin' else 'user' end))::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end $$;

create function pg_temp.expect_fail(q text, state text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlstate <> state then raise exception 'expected % but got % (%) for: %', state, sqlstate, sqlerrm, q; end if;
    return;
  end;
  raise exception 'expected % but it succeeded: %', state, q;
end $$;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'check failed: %', what; end if;
end $$;

create function pg_temp.listing(tx text default '월세', mandate jsonb default null, photos jsonb default '[]') returns jsonb
language sql as $$
  select jsonb_build_object('transaction_type', tx, 'title', '잠실동 합성 매물',
    'legal_display', jsonb_build_object('location','서울 송파구 잠실동 40, 합성 101동','area',59.9,'use','아파트',
      'total_floors',20,'floor',7,'move_in','즉시','rooms',3,'baths',2,'approved_on','2008-09-30','parking',1.2,'parking_basis','세대당',
      'fee',25,'fee_basis','정액 관리비','fee_items',jsonb_build_object('공용',15,'전기',6,'수도',4),'direction','남향','direction_basis','거실 기준','deposit',10000,'rent',200),
    'co_brokerage', true, 'photo_paths', photos,
    'mandate_basis', coalesce(mandate, jsonb_build_object('client_role','소유자','requested_on','2026-12-01','scope','월세 광고 허락')),
    'price_basis', jsonb_build_object('kind','의뢰인 제시','checked_on','2026-12-01'));
$$;

select pg_temp.check((select bool_and(public.pf_member_display_valid(d, '월세') is not distinct from want) from (
  select pg_temp.listing()->'legal_display' as b) s, lateral (values
  (b, true), ((b - 'floor') || '{"floor_band":"고층"}', true), (b || '{"floor_band":"고층"}', false), (b - 'parking_basis', false),
  (b || '{"parking_basis":"건축물대장상 총"}', false), (b - 'fee_items', false), ((b - 'fee_items') || '{"fee_unitemized":true}', true),
  ((b - 'fee_items') || '{"fee":9}', true), (b || '{"fee_items":{"공용":26}}', false), (b || '{"fee_items":{"공용":10}}', true),
  (b || '{"fee_items":{"보증":1}}', false), ((b - 'fee_items') || '{"fee":0,"fee_basis":"관리비 없음"}', true),
  ((b - 'fee_items') || '{"fee_basis":"관리비 없음"}', false), (b || '{"location":"서울 송파구 잠실동 합성"}', false),
  (b || '{"location":"서울 송파구 잠실동 101동"}', false), (b || '{"location":"서울 송파구 잠실동 40 101동 1203호"}', false), (b - 'fee', false),
  (b || '{"location":"서울 송파구 잠실동 40"}', false), (b || '{"location":"서울 송파구 잠실동 40, 단일동"}', true), (b || '{"location":"서울 송파구 잠실동 40","use":"단독주택"}', true),
  ((b - 'fee_items') || '{"fee_basis":"사용량에 따라 부과"}', false), ((b - 'fee_items') || '{"fee_basis":"사용량에 따라 부과","fee_includes":["전기","수도"]}', true),
  ((b - 'fee_items') || '{"fee_basis":"사용량에 따라 부과","fee_includes":["전기","전기"]}', false), ((b - 'fee_items') || '{"fee_basis":"사용량에 따라 부과","fee_includes":[]}', false),
  ((b - 'fee_items') || '{"fee_basis":"사용량에 따라 부과","fee_includes":["보증"]}', false), (b || '{"fee_includes":["전기"]}', false)) as t(d, want)), 'member disclosure fields');

-- 1. Offices: admin only, checks required ---------------------------------------
select pg_temp.act_as('anon');
select pg_temp.expect_fail($q$select public.admin_create_office('{}')$q$, '42501');
select pg_temp.act_as('stranger');
select pg_temp.expect_fail($q$select public.admin_create_office('{"registration_no":"11710-2026-00001"}')$q$, '42501');
select pg_temp.act_as('admin');
select pg_temp.expect_fail($q$select public.admin_create_office('{"registration_no":"11710-2026-00001","office_name":"합성A공인중개사사무소","address":"서울 송파구 합성로 1","representative":"합성대표","registered_phone":"02-000-0001","documents_checked":false,"representative_checked":true}')$q$, '22023');
select public.admin_create_office('{"registration_no":"11710-2026-00001","office_name":"합성A공인중개사사무소","address":"서울 송파구 합성로 1","representative":"합성대표","registered_phone":"02-000-0001","documents_checked":true,"representative_checked":true}') as office_a \gset
select public.admin_create_office('{"registration_no":"11710-2026-00002","office_name":"합성B공인중개사사무소","address":"서울 송파구 합성로 2","representative":"합성대표B","registered_phone":"02-000-0002","documents_checked":true,"representative_checked":true}') as office_b \gset
select public.admin_record_office_registry(:'office_a', '영업', 'land_seoul');
select public.admin_record_office_registry(:'office_b', '영업', 'land_seoul');
select public.admin_record_office_registry(:'office_b', '영업', 'land_seoul', note => '화면 값 영업중, 불일치 없음');
select pg_temp.expect_fail(format('select public.admin_record_office_registry(%L, %L, %L, note => repeat(%L, 301))', :'office_b', '영업', 'land_seoul', 'x'), '22023');
select pg_temp.act_as('postgres');
select pg_temp.check((select count(*) = 2 and count(*) filter (where detail->>'changed' = 'false' and detail->>'note' is not null and actor_id is not null) = 1 from public.pf_office_events where office_id = :'office_b' and action = 'registry'), 'every registry check is logged');
select pg_temp.act_as('admin');
select public.admin_set_office_status(:'office_a', 'active', '등록증·대표자 확인');
select public.admin_set_office_status(:'office_b', 'active', '등록증·대표자 확인');
select public.admin_issue_office_invite(:'office_a', '대표', '합성대표') as tok_a \gset
select public.admin_issue_office_invite(:'office_a', '중개보조원', '합성보조') as tok_asst \gset
select public.admin_issue_office_invite(:'office_b', '대표', '합성대표B') as tok_b \gset

-- 2. Invites: one use, one office per account --------------------------------------
select pg_temp.act_as('anon');
select pg_temp.expect_fail(format('select public.claim_office_invite(%L)', :'tok_a'), '42501');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail($q$select public.claim_office_invite('00')$q$, '22023');
select pg_temp.check(public.claim_office_invite(:'tok_a') = :'office_a'::uuid, 'owner_a joins A');
select pg_temp.expect_fail(format('select public.claim_office_invite(%L)', :'tok_b'), '22023');
select pg_temp.act_as('asst_a');
select pg_temp.expect_fail(format('select public.claim_office_invite(%L)', :'tok_a'), '22023');
select public.claim_office_invite(:'tok_asst');
select pg_temp.act_as('owner_b');
select public.claim_office_invite(:'tok_b');

-- 2b. Office context: own office and role only ------------------------------------------
select pg_temp.check(public.member_my_office_context() = jsonb_build_object('office_id', :'office_b'::uuid, 'role', '대표'), 'owner_b context');
select pg_temp.act_as('asst_a');
select pg_temp.check(public.member_my_office_context() = jsonb_build_object('office_id', :'office_a'::uuid, 'role', '중개보조원'), 'assistant context');
select pg_temp.act_as('stranger');
select pg_temp.expect_fail('select public.member_my_office_context()', '42501');
select pg_temp.act_as('anon');
select pg_temp.expect_fail('select public.member_my_office_context()', '42501');

-- 3. Posting: assistants never, evidence and legal display required -----------------
select pg_temp.act_as('asst_a');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing()), '42501');
select pg_temp.act_as('stranger');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing()), '42501');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing() - 'mandate_basis'), '22023');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing() - 'price_basis'), '22023');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)',
  pg_temp.listing(mandate => '{"client_role":"소유자","requested_on":"2999-01-01","scope":"x"}')), '22023');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)',
  pg_temp.listing(mandate => '{"client_role":"공동중개사무소","requested_on":"2026-12-01","scope":"x"}')), '22023');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing('전세')), '22023');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)',
  pg_temp.listing(photos => jsonb_build_array('member/' || :'office_b' || '/00000000-0000-4000-8000-000000000001.jpg'))), '22023');
select public.member_post_listing(pg_temp.listing(photos =>
  jsonb_build_array('member/' || :'office_a' || '/00000000-0000-4000-8000-000000000001.jpg'))) as l1 \gset
select public.member_post_listing(pg_temp.listing(mandate =>
  '{"client_role":"공동중개사무소","requested_on":"2026-12-02","scope":"공동중개 광고 허락","co_broker_office":"합성C사무소"}')) as l2 \gset

-- 4. Public view: office legal details come from the office row --------------------
select pg_temp.act_as('anon');
select pg_temp.check((select count(*) = 2 from public.pf_public_member_listings), 'two public ads');
select pg_temp.check((select registered_phone = '02-000-0001' and registration_no = '11710-2026-00001'
  and representative = '합성대표' and operator_visited_on is null
  from public.pf_public_member_listings where id = :'l1'), 'legal fields joined from office');
select pg_temp.expect_fail('select * from public.pf_member_listings', '42501');
select pg_temp.expect_fail('select * from public.pf_offices', '42501');
select pg_temp.expect_fail('select * from public.pf_listing_reports', '42501');
select pg_temp.expect_fail('select * from public.pf_member_listing_events', '42501');
select pg_temp.expect_fail(format('select public.member_list_my_listings()'), '42501');
select pg_temp.check(not exists(select from information_schema.columns
  where table_name = 'pf_public_member_listings' and column_name in ('mandate_basis','price_basis','posted_by','status_reason')),
  'evidence stays private');

-- 5. Other offices cannot touch it -------------------------------------------------
select pg_temp.act_as('owner_b');
select pg_temp.expect_fail('select * from public.pf_member_listings', '42501');
select pg_temp.expect_fail(format('select public.member_confirm_listing(%L)', :'l1'), '22023');
select pg_temp.expect_fail(format('select public.member_update_listing(%L, %L)', :'l1', pg_temp.listing()), '22023');
select pg_temp.expect_fail(format('select public.member_close_listing(%L, %L, %L)', :'l1', 'unlisted', 'member'), '22023');
select pg_temp.check((select count(*) = 0 from public.member_list_my_listings()), 'B sees none of A');
select pg_temp.expect_fail(format('select public.admin_member_listing_queue()'), '42501');
select pg_temp.expect_fail(format('select public.admin_pause_member_listing(%L, %L, %L)', :'l1', 'admin', 'x'), '42501');
select pg_temp.act_as('asst_a');
select pg_temp.check((select count(*) = 2 from public.member_list_my_listings()), 'assistant can read own office');

-- 6. Reports pause at once; the operator decides --------------------------------------
select pg_temp.act_as('anon');
select public.report_member_listing(:'l1', '연락 안 됨');
select pg_temp.check((select count(*) = 2 from public.pf_public_member_listings), 'contact report keeps ad');
select public.report_member_listing(:'l1', '허위·과장', '합성 신고');
select pg_temp.check(not exists(select from public.pf_public_member_listings where id = :'l1'), 'false-ad report pauses');
select pg_temp.expect_fail(format('select public.report_member_listing(%L, %L)', :'l1', '거래완료'), '22023');
select pg_temp.expect_fail(format('select public.report_member_listing(%L, %L)', :'l2', '스팸'), '22023');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail(format('select public.member_confirm_listing(%L)', :'l1'), '22023');
select pg_temp.act_as('admin');
select pg_temp.check((select open_reports = 2 and status = 'paused' and status_source = 'report'
  from public.admin_member_listing_queue() where listing_id = :'l1'), 'queue shows paused ad and reports');
select public.admin_resume_member_listing(:'l1', '현장 통화로 거래 가능 확인');
select pg_temp.check(not exists(select from public.admin_member_listing_queue() where listing_id = :'l1'), 'queue cleared');

-- 7. Deal notice: no resume, removal recorded ---------------------------------------
select public.admin_pause_member_listing(:'l1', 'authority_notice', '관청 계약 통보(합성)', clock_timestamp() - interval '1 hour');
select pg_temp.expect_fail(format('select public.admin_resume_member_listing(%L, %L)', :'l1', 'x'), '22023');
select pg_temp.check((select notice_age >= interval '1 hour' from public.admin_member_listing_queue() where listing_id = :'l1'), 'notice clock shown');
select public.admin_close_member_listing(:'l1', 'completed', 'deal_completed', '계약 체결 확인');
select pg_temp.check((select array_agg(action order by id) = array['post','report','pause','resume','pause','complete']
  from public.admin_list_member_listing_events(:'l1')), 'event trail');
select pg_temp.check((select snapshot->'office'->>'registered_phone' = '02-000-0001'
  from public.admin_list_member_listing_events(:'l1') order by id limit 1), 'snapshot keeps office legal details');
select public.admin_record_operator_visit(:'l2', '{"visited_on":"2026-12-05","visitor":"롯데부동산","scope":"내부·가격표 확인"}');
select pg_temp.expect_fail(format('select public.admin_record_operator_visit(%L, %L)', :'l2', '{"visited_on":"2026-12-05"}'), '22023');
select pg_temp.act_as('anon');
select pg_temp.check((select operator_visited_on = '2026-12-05' and operator_visit_scope is not null from public.pf_public_member_listings where id = :'l2'), 'operator visit shown');

-- 8. Registry and sanctions ------------------------------------------------------------
select pg_temp.act_as('service');
select public.admin_record_office_registry(:'office_a', '영업', 'seoul_api', '업무정지', current_date - 1, current_date + 30);
select pg_temp.act_as('anon');
select pg_temp.check(not exists(select from public.pf_public_member_listings where id = :'l2'), 'active suspension hides');
select pg_temp.act_as('admin');
select pg_temp.expect_fail(format('select public.admin_review_office_sanction(%L, %L)', :'office_a', '검토'), '22023');
select public.admin_record_office_registry(:'office_a', '영업', 'seoul_api', '과태료', current_date - 10, null);
select pg_temp.act_as('anon');
select pg_temp.check(not exists(select from public.pf_public_member_listings where id = :'l2'), 'unreviewed sanction hides');
select pg_temp.act_as('admin');
select public.admin_review_office_sanction(:'office_a', '과태료는 광고 중단 사유 아님(합성)');
select pg_temp.act_as('anon');
select pg_temp.check(exists(select from public.pf_public_member_listings where id = :'l2'), 'reviewed fine shows');
select pg_temp.act_as('admin');
select public.admin_record_office_registry(:'office_a', '영업', 'seoul_api', '과태료', current_date - 10, current_date + 1);
select pg_temp.act_as('anon');
select pg_temp.check(not exists(select from public.pf_public_member_listings where id = :'l2'), 'changed sanction needs new review');
select pg_temp.act_as('admin');
select public.admin_record_office_registry(:'office_a', '폐업', 'seoul_api');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing()), '42501');
select public.member_close_listing(:'l2', 'unlisted', 'member');
select pg_temp.act_as('stranger');
select pg_temp.expect_fail(format('select public.admin_record_office_registry(%L, %L, %L)', :'office_a', '영업', 'seoul_api'), '42501');

-- 9. Freshness: 7-day registry for new posts, 30-day public, 45-day expiry ------------
select pg_temp.act_as('owner_b');
select public.member_post_listing(pg_temp.listing()) as l3 \gset
select pg_temp.act_as('postgres');
update public.pf_offices set registry_checked_at = clock_timestamp() - interval '8 days' where id = :'office_b';
select pg_temp.act_as('owner_b');
select pg_temp.expect_fail(format('select public.member_post_listing(%L)', pg_temp.listing()), '42501');
select pg_temp.act_as('anon');
select pg_temp.check(exists(select from public.pf_public_member_listings where id = :'l3'), 'stale check keeps existing ad');
select pg_temp.act_as('postgres');
update public.pf_offices set registry_checked_at = clock_timestamp() where id = :'office_b';
update public.pf_member_listings set last_confirmed_at = clock_timestamp() - interval '31 days' where id = :'l3';
select pg_temp.act_as('anon');
select pg_temp.check(not exists(select from public.pf_public_member_listings where id = :'l3'), '30 days hides');
select pg_temp.act_as('owner_b');
select public.member_confirm_listing(:'l3');
select pg_temp.act_as('anon');
select pg_temp.check(exists(select from public.pf_public_member_listings where id = :'l3'), 'confirm restores');
select pg_temp.act_as('postgres');
update public.pf_member_listings set last_confirmed_at = clock_timestamp() - interval '46 days' where id = :'l3';
select pg_temp.act_as('stranger');
select pg_temp.expect_fail('select public.pf_expire_member_listings()', '42501');
select pg_temp.act_as('service');
select pg_temp.check(public.pf_expire_member_listings() = 1, 'one expired');
select pg_temp.act_as('owner_b');
select pg_temp.check((select status = 'unlisted' and status_source = 'recheck_expired' from public.member_list_my_listings() where id = :'l3'), 'expired is unlisted');

-- 9b. Registry job reads registration numbers only, service_role only ---------------------
select pg_temp.act_as('anon');
select pg_temp.expect_fail('select * from public.pf_registry_targets()', '42501');
select pg_temp.act_as('owner_a');
select pg_temp.expect_fail('select * from public.pf_registry_targets()', '42501');
select pg_temp.act_as('postgres');
update public.pf_offices set status = 'left' where id = :'office_a';
select pg_temp.act_as('service');
select pg_temp.check(exists(select from public.pf_registry_targets() where id = :'office_b'), 'registry job sees office b');
select pg_temp.check(not exists(select from public.pf_registry_targets() where id = :'office_a'), 'left office skipped');
select public.admin_record_office_registry(:'office_b', '영업', 'seoul_api');
select pg_temp.expect_fail('select * from public.pf_offices', '42501');
select pg_temp.act_as('postgres');
select pg_temp.check((select registry_source = 'seoul_api' from public.pf_offices where id = :'office_b'), 'service writes registry');
select pg_temp.act_as('postgres');
update public.pf_offices set status = 'active' where id = :'office_a';

-- 10. Audit rows cannot be changed, even by the owner role ------------------------------
select pg_temp.act_as('postgres');
select pg_temp.expect_fail(format('update public.pf_member_listing_events set reason = %L', 'x'), '42501');
select pg_temp.expect_fail('delete from public.pf_office_events', '42501');
select pg_temp.act_as('admin');
select pg_temp.expect_fail(format('select public.admin_remove_office_member(%L, %L)', gen_random_uuid(), 'x'), '22023');

select pg_temp.act_as('postgres');
rollback;
\set QUIET off
select 'P2-M1 verify: ok' as result;
