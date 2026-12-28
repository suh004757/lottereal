-- Synthetic rows only. Nothing persists beyond this test.
begin;
set local plpgsql.check_asserts=on;
set local time zone 'Pacific/Honolulu';
do $$
declare actor constant uuid := '00000000-0000-4000-8000-000000000069';
  this_month date := date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')::date;
  ad jsonb := '{"source":"직방","source_ref":"sample-a","deal_type":"전세","price_text":"시험 5억","dong":"잠실동","lot":"9999-9999","advertised_on":"2020-01-01"}';
  listed jsonb; g uuid; split uuid; new_group uuid; imported_group uuid; wrong_group uuid;
  a uuid; b uuid; wrong_candidate uuid;
  source_ids uuid[]; batch integer; elapsed interval; started timestamptz;
  g_reviewed timestamptz; target_reviewed timestamptz; source_reviewed timestamptz; wrong_reviewed timestamptz;
  target_metadata jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"member"}}',true);
  set local role authenticated;
  begin perform public.pf_admin_deal_groups(); assert false,'member list';
  exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_link_deal(null,null,null,null); assert false,'member link';
  exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_undo_deal(null,null,null); assert false,'member undo';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role anon;
  begin perform public.pf_admin_deal_groups(); assert false,'anon list';
  exception when insufficient_privilege then null; end;
  begin perform * from public.pf_deal_candidates; assert false,'anon table';
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  set local role authenticated;
  assert public.pf_admin_import_deal_candidates(jsonb_build_array(ad))='{"inserted":1,"skipped":0}';
  listed := public.pf_admin_deal_groups();
  select (r->>'id')::uuid,(r->'candidates'->0->>'id')::uuid into strict g,a
    from jsonb_array_elements(listed) r where r->'candidates'->0->>'source_ref'='sample-a';
  perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||jsonb_build_object('source_ref','sample-b','advertised_on',this_month::text)));
  listed := public.pf_admin_deal_groups();
  select (r->'candidates'->0->>'id')::uuid into strict b from jsonb_array_elements(listed) r where r->>'id'=g::text;
  assert a<>b;
  begin perform public.pf_admin_judge_deal(g,'not_ours',null,null,null,array[a]); assert false,'stale membership';
  exception when sqlstate 'LR691' then null; end;
  begin perform public.pf_admin_judge_deal(g,'not_ours',null,null,null,array[a,b,b]); assert false,'duplicate ids';
  exception when sqlstate 'LR691' then null; end;
  begin perform public.pf_admin_judge_deal(g,'ours',(this_month+interval '1 month')::date,'빌라',null,array[b,a]); assert false,'future month';
  exception when sqlstate 'LR692' then null; end;
  begin perform public.pf_admin_judge_deal(g,'ours','2019-12-01','빌라',null,array[b,a]); assert false,'before first ad';
  exception when sqlstate 'LR693' then null; end;
  split := public.pf_admin_split_deal(g,b);
  begin perform public.pf_admin_judge_deal(g,'not_ours',null,null,null,array[a,b]); assert false,'stale after split';
  exception when sqlstate 'LR691' then null; end;
  -- Old ad can have an old contract; exactly 36 months back stays private.
  perform public.pf_admin_judge_deal(g,'ours',(this_month-interval '36 months')::date,'빌라',null,array[a]);
  perform public.pf_admin_judge_deal(split,'ours',this_month,'빌라',null,array[b]);
  assert public.pf_admin_import_deal_candidates(jsonb_build_array(ad||'{"price_text":"변경값"}'::jsonb))='{"inserted":0,"skipped":1}';
  perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||'{"source_ref":"sample-c"}'::jsonb,ad||'{"source_ref":"sample-d"}'::jsonb));
  listed := public.pf_admin_deal_groups();
  select (r->>'id')::uuid into strict new_group from jsonb_array_elements(listed) r
    where r->>'status'='waiting' and r->'candidates' @> '[{"source_ref":"sample-c"},{"source_ref":"sample-d"}]';
  assert (select r->'candidates' @> '[{"source_ref":"sample-a","price_text":"시험 5억"}]' and jsonb_array_length(r->'candidates')=1
    from jsonb_array_elements(listed) r where r->>'id'=g::text),'judged group mutated';
  assert new_group<>g and new_group<>split;
  begin perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||'{"source":"다른광고"}'::jsonb)); assert false,'foreign source';
  exception when invalid_parameter_value then null; end;
  begin perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||'{"source_ref":"010-0000-0000"}'::jsonb)); assert false,'private value';
  exception when invalid_parameter_value then null; end;
  reset role;
  assert (select reviewed_by=actor and reviewed_at is not null from public.pf_deal_groups where id=split);
  select reviewed_at into target_reviewed from public.pf_deal_groups where id=split;
  select reviewed_at into g_reviewed from public.pf_deal_groups where id=g;
  assert (select jsonb_typeof(r->'reviewed_at')='string'
                 and (r->>'reviewed_at')::timestamptz=target_reviewed
    from jsonb_array_elements(listed) r where r->>'id'=split::text),'reviewed_at JSON round trip';
  set local role anon;
  assert (select count(*)=1 from public.pf_public_brokered_homes()
    where dong='잠실동' and deal_month=this_month and area_band is null);
  assert (select count(*)=1 from public.pf_public_brokered_homes() where dong='잠실동');
  assert (select (select array_agg(key order by key) from jsonb_object_keys(to_jsonb(r)) key)=
    array['area_band','deal_month','deal_type','dong','home_type'] from public.pf_public_brokered_homes() r where dong='잠실동');
  reset role;
  set local role authenticated;
  select array_agg((candidate->>'id')::uuid order by (candidate->>'id')::uuid) into source_ids
    from jsonb_array_elements(listed) r
    cross join lateral jsonb_array_elements(r->'candidates') candidate
    where r->>'id'=new_group::text;
  begin
    perform public.pf_admin_judge_deal(new_group,'ours',this_month,'빌라',null,source_ids);
    assert false,'separate judgment without confirmation';
  exception when sqlstate 'LR695' then null; end;
  perform public.pf_admin_judge_deal(new_group,'ours',this_month,'빌라',null,source_ids,true);
  reset role;
  select reviewed_at into source_reviewed from public.pf_deal_groups where id=new_group;
  set local role authenticated;
  begin
    perform public.pf_admin_undo_deal(new_group,source_reviewed+interval '1 microsecond',source_ids);
    assert false,'stale undo timestamp';
  exception when sqlstate 'LR694' then null; end;
  reset role;
  assert (select status='ours' and reviewed_at=source_reviewed from public.pf_deal_groups where id=new_group);
  set local role authenticated;
  perform public.pf_admin_undo_deal(new_group,source_reviewed,source_ids);
  begin
    perform public.pf_admin_undo_deal(new_group,source_reviewed,source_ids);
    assert false,'undo after concurrent undo';
  exception when sqlstate 'LR694' then null; end;
  perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||
    '{"source_ref":"sample-wrong-target","lot":"9997-9997"}'::jsonb));
  listed:=public.pf_admin_deal_groups();
  select (r->>'id')::uuid,(r->'candidates'->0->>'id')::uuid into strict wrong_group,wrong_candidate
    from jsonb_array_elements(listed) r where r->'candidates' @> '[{"source_ref":"sample-wrong-target"}]';
  perform public.pf_admin_judge_deal(wrong_group,'ours',this_month,'빌라',null,array[wrong_candidate]);
  listed:=public.pf_admin_deal_groups();
  select (r->>'reviewed_at')::timestamptz into strict wrong_reviewed
    from jsonb_array_elements(listed) r where r->>'id'=wrong_group::text;
  begin
    perform public.pf_admin_link_deal(new_group,wrong_group,source_ids,wrong_reviewed);
    assert false,'link target address mismatch';
  exception when sqlstate 'LR694' then null; end;
  begin
    perform public.pf_admin_link_deal(new_group,split,source_ids[1:1],target_reviewed);
    assert false,'stale link membership';
  exception when sqlstate 'LR691' then null; end;
  begin
    perform public.pf_admin_link_deal(new_group,split,source_ids,target_reviewed+interval '1 microsecond');
    assert false,'stale link target';
  exception when sqlstate 'LR694' then null; end;
  reset role;
  select to_jsonb(x) - 'id' into target_metadata from public.pf_deal_groups x where id=split;
  set local role authenticated;
  perform public.pf_admin_link_deal(new_group,split,source_ids,target_reviewed);
  reset role;
  assert (select to_jsonb(x) - 'id'=target_metadata from public.pf_deal_groups x where id=split),
    'target judgment metadata changed';
  assert (select not is_primary and status='waiting' and not exists(
    select from public.pf_deal_candidates c where c.group_id=new_group)
    from public.pf_deal_groups where id=new_group),'empty source not retained/demoted';
  set local role authenticated;
  listed := public.pf_admin_deal_groups();
  assert not exists(select from jsonb_array_elements(listed) r where r->>'id'=new_group::text),
    'empty source visible';
  perform public.pf_admin_import_deal_candidates(jsonb_build_array(ad||'{"source_ref":"sample-e"}'::jsonb));
  listed := public.pf_admin_deal_groups();
  select (r->>'id')::uuid into strict imported_group from jsonb_array_elements(listed) r
    where r->'candidates' @> '[{"source_ref":"sample-e"}]';
  reset role;
  assert imported_group<>new_group and (select is_primary and status='waiting'
    from public.pf_deal_groups where id=imported_group),'import reused empty linked source';
  set local role authenticated;
  perform public.pf_admin_undo_deal(g,g_reviewed,array[a]); -- must not collide with the new waiting group
  begin
    perform public.pf_admin_undo_deal(split,target_reviewed,array[b]);
    assert false,'undo from a screen opened before the link';
  exception when sqlstate 'LR694' then null; end;
  perform public.pf_admin_undo_deal(split,target_reviewed,array[b]||source_ids);
  perform public.pf_admin_judge_deal(split,'not_ours',null,null,null,array[b]||source_ids);
  reset role;
  select reviewed_at into target_reviewed from public.pf_deal_groups where id=split;
  set local role authenticated;
  perform public.pf_admin_undo_deal(split,target_reviewed,array[b]||source_ids);
  wrong_group := public.pf_admin_split_deal(split,source_ids[1]);
  reset role;
  assert (select group_id=wrong_group from public.pf_deal_candidates where id=source_ids[1]),
    'linked advertisement could not be split out after undo';
  assert (select status='waiting' and reviewed_by is null and reviewed_at is null and not is_primary from public.pf_deal_groups where id=g);
  assert (select status='waiting' from public.pf_deal_groups where id=split);

  set local role authenticated;
  for batch in 0..2 loop
    perform public.pf_admin_import_deal_candidates((select jsonb_agg(ad||jsonb_build_object(
      'source_ref','perf-'||i,'lot','9998-'||((i-1)%464+5000),'advertised_on',(this_month-i)::text))
      from generate_series(batch*200+1,least(batch*200+200,557)) i));
  end loop;
  started := clock_timestamp();
  listed := public.pf_admin_deal_groups();
  elapsed := clock_timestamp()-started;
  assert (select count(*)=464 and sum(jsonb_array_length(r->'candidates'))=557
    from jsonb_array_elements(listed) r where r->'candidates'->0->>'source_ref' like 'perf-%');
  assert not exists (select from (select r->'candidates'->0->>'advertised_on' as newest,
    lag(r->'candidates'->0->>'advertised_on') over (order by n) as prev
    from jsonb_array_elements(listed) with ordinality j(r,n)) s where prev<newest);
  assert elapsed < interval '1 second',elapsed::text;
  raise notice '069 list: 557 synthetic ads / 464 groups, %',elapsed;
  reset role;
end $$;
rollback;
