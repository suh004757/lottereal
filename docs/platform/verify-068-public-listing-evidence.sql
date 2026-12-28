-- Run on an isolated database after 068. Synthetic rows are rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare actor uuid := '00000000-0000-4000-8000-000000000068';
  listing uuid := '10000000-0000-4000-8000-000000000068';
  first_verification uuid := '20000000-0000-4000-8000-000000000068';
  changed_verification uuid := '30000000-0000-4000-8000-000000000068';
  private_verification uuid := '40000000-0000-4000-8000-000000000068';
  evidence jsonb; suffix text; candidate uuid;
begin
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_listing_official_field_evidence'::regclass);
  assert not has_table_privilege('anon','public.pf_listing_official_field_evidence','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('authenticated','public.pf_listing_official_field_evidence','SELECT,INSERT,UPDATE,DELETE');
  assert has_table_privilege('service_role','public.pf_listing_official_field_evidence','SELECT,INSERT,UPDATE,DELETE');
  assert not exists(select from information_schema.columns where table_schema='public'
    and table_name in ('pf_listing_official_field_evidence','pf_public_listing_verifications_h1')
    and column_name in ('unit','unit_note','unit_id'));

  insert into auth.users(id) values(actor);
  insert into public.property_listings(id,title,address) values(listing,'합성 근거 확인 매물','잠실동 9999-9999 A동');
  insert into public.building_register_cache(bjdong_cd,plat_gb_cd,bun,ji,buildings,fetched_at)
  values('10100','0','9999','9999','[{"dong":"A동","mainUse":"합성 공동주택","approvalDate":"1999-01-01","aboveFloors":2,"parking":3}]',
    statement_timestamp());
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  values(first_verification,listing,'owner_listed','unknown','매매',
    '{"location":"잠실동 9999-9999 A동","use":"합성 공동주택","price":1,"area":1,"floor":1,"total_floors":2,"move_in":"즉시","rooms":1,"baths":1,"approved_on":"2020-01-01","parking":3,"parking_basis":"건축물대장상 총","fee":0,"fee_basis":"관리비 없음","direction":"남향","direction_basis":"거실 기준"}',
    '{}',actor,'전화','2026-12-28 00:00:00+09');
  select official_field_evidence into evidence from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert evidence ?& array['use','total_floors','parking'] and not evidence ? 'approved_on';
  assert evidence->'use'->>'source'='국토교통부 건축물대장';
  assert evidence->'use'->>'checked_on'=(statement_timestamp() at time zone 'Asia/Seoul')::date::text;
  assert evidence::text !~* '(unit|호수|301호)';

  -- Try every untrusted suffix on a single-building parcel, including labels
  -- that would otherwise match an exact or whitespace-normalized dong.
  update public.building_register_cache set buildings=jsonb_set(buildings,'{0,dong}','"B동"')
    where (bjdong_cd,plat_gb_cd,bun,ji)=('10100','0','9999','9999');
  foreach suffix in array array['B동3층','B 동','비동','별관','(예시빌라)','나동 201','B동 별관','B동,','b동'] loop
    insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
      verification_evidence,verified_by,intake_channel,verified_at)
    select gen_random_uuid(),listing,tier,listing_scope,transaction_type,
      jsonb_set(legal_display,'{location}',to_jsonb('서울특별시 송파구 잠실동 9999-9999 '||suffix)),
      verification_evidence,verified_by,intake_channel,'2026-12-27 23:59:59+09'
    from public.pf_listing_verifications where id=first_verification returning id into candidate;
    assert not exists(select from public.pf_listing_official_field_evidence where verification_id=candidate), suffix;
  end loop;
  update public.building_register_cache set buildings=jsonb_set(buildings,'{0,dong}','"A동"')
    where (bjdong_cd,plat_gb_cd,bun,ji)=('10100','0','9999','9999');

  update public.property_listings set address='잠실동 9999-9999 B동' where id=listing;
  assert (select official_field_evidence='{}' from public.pf_public_listing_verifications_h1 where listing_id=listing);
  update public.property_listings set address='잠실동 9999-9999 A동' where id=listing;
  update public.pf_listing_verifications set legal_display=jsonb_set(legal_display,'{location}','"잠실동 9999-9999 B동"') where id=first_verification;
  assert (select official_field_evidence='{}' from public.pf_public_listing_verifications_h1 where listing_id=listing);
  update public.pf_listing_verifications set legal_display=jsonb_set(legal_display,'{location}','"잠실동 9999-9999 A동"') where id=first_verification;

  -- A staff-authored replacement verification gets no inherited badge, even when most values remain equal.
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select changed_verification,listing,tier,listing_scope,transaction_type,
    jsonb_set(legal_display,'{use}','"직원이 바꾼 합성 용도"'),verification_evidence,verified_by,intake_channel,
    '2026-12-28 00:00:01+09' from public.pf_listing_verifications where id=first_verification;
  select official_field_evidence into evidence from public.pf_public_listing_verifications_h1 where listing_id=listing;
  assert not evidence ? 'use' and evidence ?& array['total_floors','parking'];

  -- A single cached building still has to match a supplied dong.
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select '50000000-0000-4000-8000-000000000068',listing,tier,listing_scope,transaction_type,
    jsonb_set(legal_display,'{location}','"잠실동 9999-9999 B동"'),verification_evidence,verified_by,intake_channel,
    '2026-12-28 00:00:01.1+09' from public.pf_listing_verifications where id=first_verification;
  assert (select official_field_evidence='{}' from public.pf_public_listing_verifications_h1 where listing_id=listing);
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select '60000000-0000-4000-8000-000000000068',listing,tier,listing_scope,transaction_type,
    jsonb_set(legal_display,'{location}','"잠실동 9999-9999"'),verification_evidence,verified_by,intake_channel,
    '2026-12-28 00:00:01.2+09' from public.pf_listing_verifications where id=first_verification;
  assert (select official_field_evidence ? 'total_floors' from public.pf_public_listing_verifications_h1 where listing_id=listing);
  update public.building_register_cache set buildings=buildings || '[{"dong":"B동","aboveFloors":2}]'::jsonb
    where (bjdong_cd,plat_gb_cd,bun,ji)=('10100','0','9999','9999');
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select '70000000-0000-4000-8000-000000000068',listing,tier,listing_scope,transaction_type,
    legal_display,verification_evidence,verified_by,intake_channel,'2026-12-28 00:00:01.3+09'
    from public.pf_listing_verifications where id='60000000-0000-4000-8000-000000000068';
  assert (select official_field_evidence='{}' from public.pf_public_listing_verifications_h1 where listing_id=listing);
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select '80000000-0000-4000-8000-000000000068',listing,tier,listing_scope,transaction_type,
    legal_display,verification_evidence,verified_by,intake_channel,'2026-12-28 00:00:01.4+09'
    from public.pf_listing_verifications where id=first_verification;
  assert (select official_field_evidence ? 'use' from public.pf_public_listing_verifications_h1 where listing_id=listing);

  -- Even a malformed legacy row cannot expose its unit through the anonymous view.
  insert into public.pf_listing_verifications(id,listing_id,tier,listing_scope,transaction_type,legal_display,
    verification_evidence,verified_by,intake_channel,verified_at)
  select private_verification,listing,tier,listing_scope,transaction_type,
    jsonb_set(legal_display,'{location}','"잠실동 9999-9999 합성 A동 301호"'),verification_evidence,verified_by,intake_channel,
    '2026-12-28 00:00:02+09' from public.pf_listing_verifications where id=changed_verification;
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id=listing);

  begin
    insert into public.pf_listing_official_field_evidence values(changed_verification,'unit','"301호"',clock_timestamp(),'합성',null);
    assert false,'unit evidence accepted';
  exception when check_violation then null; end;
end $$;
rollback;