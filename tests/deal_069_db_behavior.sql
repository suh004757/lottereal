-- Behavior checks for 069. All fixtures are synthetic and rolled back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare admin_id constant uuid := '00000000-0000-4000-8000-000000000069';
  payload jsonb; groups jsonb; primary_group uuid; split_group uuid; split_candidate uuid;
  other_group uuid; old_group uuid; future_group uuid; no_band_group uuid; before_group uuid; public_row record;
begin
  -- The role may execute admin RPCs, but a non-admin member is denied by pf_require_admin.
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000169',true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"member"}}',true);
  execute 'set local role authenticated';
  begin
    perform public.pf_admin_deal_groups();
    assert false,'member reached admin groups';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  execute 'set local role anon';
  begin
    perform public.pf_admin_deal_groups();
    assert false,'anon reached admin groups';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  execute 'set local role authenticated';
  payload := public.pf_admin_import_deal_candidates(jsonb_build_array(
    jsonb_build_object('source','portal_a','source_ref','same-1','deal_type','매매','price_text','12억','dong',' 잠실동 ','lot','12 - 3','advertised_on','2026-01-02'),
    jsonb_build_object('source','portal_b','source_ref','same-2','deal_type','매매','price_text','12억 5천','dong','잠실동','lot','12-3','advertised_on','2026-01-03'),
    jsonb_build_object('source','portal_a','source_ref','other','deal_type','전세','price_text','8억','dong','삼전동','lot','7','advertised_on','2026-01-04'),
    jsonb_build_object('source','portal_a','source_ref','old','deal_type','월세','price_text','1억/100','dong','석촌동','lot','8','advertised_on','2026-01-05'),
    jsonb_build_object('source','portal_a','source_ref','future','deal_type','전세','price_text','9억','dong','송파동','lot','9','advertised_on','2026-01-06'),
    jsonb_build_object('source','portal_a','source_ref','no-band','deal_type','매매','price_text','7억','dong','가락동','lot','10','advertised_on','2026-01-07')));
  assert payload='{"inserted":6,"skipped":0}'::jsonb,payload::text;
  groups := public.pf_admin_deal_groups();
  assert (select count(*)=5 from jsonb_array_elements(groups) g
    where g->'candidates'->0->>'source' like 'portal_%'),groups::text;
  assert not exists(select from jsonb_array_elements(groups) g
    where (select array_agg(k order by k) from jsonb_object_keys(g) k)
      <> array['area_band','candidates','deal_month','home_type','id','status']);
  assert not exists(select from jsonb_array_elements(groups) g cross join lateral jsonb_array_elements(g->'candidates') c
    where (select array_agg(k order by k) from jsonb_object_keys(c) k)
      <> array['advertised_on','deal_type','dong','id','lot','price_text','source','source_ref']);
  execute 'reset role';

  select g.id into strict primary_group from public.pf_deal_groups g
    where (g.dong,g.lot,g.deal_type,g.is_primary)=('잠실동','12-3','매매',true);
  assert (select count(*)=2 from public.pf_deal_candidates where group_id=primary_group);
  select id into strict split_candidate from public.pf_deal_candidates where source_ref='same-2';

  execute 'set local role authenticated';
  split_group := public.pf_admin_split_deal(primary_group,split_candidate);
  assert split_group<>primary_group;
  before_group := split_group;
  payload := public.pf_admin_import_deal_candidates('[{"source":"portal_b","source_ref":"same-2","deal_type":"전세","price_text":"변경값","dong":"가락동","lot":"999","advertised_on":"2026-02-02"}]');
  assert payload='{"inserted":0,"skipped":1}'::jsonb;
  execute 'reset role';
  assert (select group_id=before_group and deal_type='매매' and price_text='12억 5천' and dong='잠실동' and lot='12-3'
    from public.pf_deal_candidates where id=split_candidate),'reimport overwrote or regrouped';

  execute 'set local role authenticated';
  perform public.pf_admin_judge_deal(primary_group,'ours',date_trunc('month',current_date)::date,'아파트','전용 60~85㎡');
  perform public.pf_admin_judge_deal(split_group,'ours',date_trunc('month',current_date)::date,'아파트','전용 60~85㎡');
  begin
    perform public.pf_admin_judge_deal(primary_group,'not_ours',null,null,null);
    assert false,'group judged twice';
  exception when object_not_in_prerequisite_state then null; end;
  execute 'reset role';
  assert (select reviewed_by=admin_id and reviewed_at is not null from public.pf_deal_groups where id=primary_group);

  select id into strict other_group from public.pf_deal_groups where dong='삼전동';
  select id into strict old_group from public.pf_deal_groups where dong='석촌동';
  select id into strict future_group from public.pf_deal_groups where dong='송파동';
  select id into strict no_band_group from public.pf_deal_groups where dong='가락동';
  execute 'set local role authenticated';
  perform public.pf_admin_judge_deal(other_group,'not_ours',null,null,null);
  perform public.pf_admin_judge_deal(old_group,'ours',(date_trunc('month',current_date)-interval '36 months')::date,'빌라','전용 40~60㎡');
  perform public.pf_admin_judge_deal(future_group,'ours',(date_trunc('month',current_date)+interval '1 month')::date,'오피스텔','전용 40㎡ 미만');
  perform public.pf_admin_judge_deal(no_band_group,'ours',date_trunc('month',current_date)::date,'단독주택',null);
  execute 'reset role';

  -- Anonymous output keeps duplicate public tuples and has exactly the five contracted fields.
  execute 'set local role anon';
  assert (select count(*)=3 from public.pf_public_brokered_homes());
  assert (select count(*)=2 from public.pf_public_brokered_homes()
    where (dong,home_type,deal_type,area_band,deal_month)=('잠실동','아파트','매매','전용 60~85㎡',date_trunc('month',current_date)::date));
  for public_row in select * from public.pf_public_brokered_homes() loop
    assert (select array_agg(k order by k) from jsonb_object_keys(to_jsonb(public_row)) k)
      = array['area_band','deal_month','deal_type','dong','home_type'];
    assert to_jsonb(public_row)::text !~ '(source|source_ref|price|lot|review)';
  end loop;
  execute 'reset role';

  execute 'set local role authenticated';
  perform public.pf_admin_undo_deal(split_group);
  execute 'reset role';
  assert (select status='waiting' and deal_month is null and home_type is null and area_band is null
      and reviewed_by is null and reviewed_at is null from public.pf_deal_groups where id=split_group);
  execute 'set local role anon';
  assert (select count(*)=2 from public.pf_public_brokered_homes());
  execute 'reset role';

  execute 'set local role authenticated';
  begin
    perform public.pf_admin_import_deal_candidates('[{"source":"portal_x","source_ref":"private","deal_type":"매매","price_text":"010-1234-5678","dong":"잠실동","lot":"1","advertised_on":"2026-01-01"}]');
    assert false,'private value accepted';
  exception when invalid_parameter_value then null; end;
  execute 'reset role';
end $$;
rollback;
select '069 behavior: ok';
