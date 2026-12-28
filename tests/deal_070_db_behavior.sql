-- Synthetic 070 behavior checks. The transaction is always rolled back.
begin;
set local plpgsql.check_asserts=on;
set local time zone 'Pacific/Honolulu';
create function pg_temp.add_group(p_ref text,p_dong text,p_lot text,p_deal text,p_ad date) returns uuid
language plpgsql as $$
declare g uuid;
begin
  insert into public.pf_deal_groups(dong,lot,deal_type) values(p_dong,p_lot,p_deal) returning id into g;
  insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
    values(g,'직방',p_ref,p_deal,'합성 가격',p_dong,p_lot,p_ad);
  return g;
end $$;
do $$
declare actor constant uuid:='00000000-0000-4000-8000-000000000070';
  month0 date:=date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')::date;
  g_visible uuid; g_boundary uuid; g_old uuid; g_future uuid; g_notours uuid;
  g_active uuid; g_closed uuid; g_ambiguous uuid; g_waiting_import uuid;
  g_later_import uuid; g_posted_import uuid; g_ended_import uuid; g_mixed uuid; g_stale uuid; g_twin uuid;
  payload jsonb; version1 text; version2 text; candidate_keys text[]; row_keys text[];
begin
  g_visible:=pg_temp.add_group('070-visible-a','잠실동','9001-1','전세',(month0-interval '2 months')::date);
  insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
    values(g_visible,'직방','070-visible-b','전세','합성 가격','잠실동','9001-1',month0+interval '15 days');
  g_boundary:=pg_temp.add_group('070-boundary','삼전동','9002-1','매매',(month0-interval '23 months')::date);
  g_old:=pg_temp.add_group('070-old','삼전동','9003-1','매매',(month0-interval '24 months')::date);
  g_future:=pg_temp.add_group('070-future','삼전동','9004-1','매매',(month0+interval '1 month')::date);
  g_notours:=pg_temp.add_group('070-not-ours','석촌동','9005-1','월세',month0);
  update public.pf_deal_groups set status='not_ours',reviewed_by=actor,reviewed_at=clock_timestamp()
    where id=g_notours;
  g_active:=pg_temp.add_group('070-active','방이동','9006-1','전세',month0);
  insert into public.property_listings(property_type,address) values('전세','서울 송파구 방이동 9006-1 A동');
  g_closed:=pg_temp.add_group('070-closed','가락동','9007-1','전세',month0);
  insert into public.property_listings(property_type,address,closed_at)
    values('전세','가락동 9007-1',clock_timestamp());
  g_ambiguous:=pg_temp.add_group('070-ambiguous','문정동','9008-1','매매',month0);
  insert into public.property_listings(property_type,address) values('매매','문정동 합성 주소 확인 필요');
  -- Must not hide sale advertisements in every other dong.
  insert into public.property_listings(property_type,address) values('매매','동을 적지 않은 시험 건물 12');
  g_waiting_import:=pg_temp.add_group('070-import-waiting','장지동','9009-1','매매',month0);
  insert into public.pf_imported_listings(facts,status)
    values(jsonb_build_object('address','장지동 9009-1','transaction_type','매매'),'waiting');
  g_later_import:=pg_temp.add_group('070-import-later','오금동','9010-1','전세',month0);
  insert into public.pf_imported_listings(facts,status)
    values(jsonb_build_object('address','오금동 9010-1','transaction_type','전세'),'later');
  g_posted_import:=pg_temp.add_group('070-import-posted','거여동','9011-1','월세',month0);
  insert into public.pf_imported_listings(facts,status)
    values(jsonb_build_object('address','거여동 9011-1','transaction_type','월세'),'posted');
  g_ended_import:=pg_temp.add_group('070-import-ended','마천동','9012-1','월세',month0);
  insert into public.pf_imported_listings(facts,status)
    values(jsonb_build_object('address','마천동 9012-1','transaction_type','월세'),'ended');
  g_mixed:=pg_temp.add_group('070-mixed-a','풍납동','9013-1','전세',month0);
  insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
    values(g_mixed,'직방','070-mixed-b','전세','합성 가격','풍납동','9013-2',month0);
  -- Same parcel under another deal name, or the same ad number without a readable type, is current stock.
  perform pg_temp.add_group('070-renamed-type','위례동','9015-1','매매',month0);
  insert into public.property_listings(property_type,address) values('사옥 매매','위례동 9015-1');
  perform pg_temp.add_group('070-same-ref','오륜동','9016-1','전세',month0);
  insert into public.pf_imported_listings(source,source_ref,facts,status) values('직방','070-same-ref','{}','waiting');
  -- A re-ad kept in a second group is still one home; hiding either group hides the home.
  insert into public.pf_deal_groups(dong,lot,deal_type,is_primary) values('잠실동','9001-1','전세',false) returning id into g_twin;
  insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
    values(g_twin,'직방','070-twin','전세','합성 가격','잠실동','9001-1',month0);
  g_stale:=pg_temp.add_group('070-stale','송파동','9014-1','전세',(month0-interval '24 months')::date);

  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"member"}}',true);
  set local role authenticated;
  begin perform public.pf_admin_past_ads(); assert false,'member admin list';
  exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_set_past_ad_hidden(g_visible,true,'x'); assert false,'member visibility write';
  exception when insufficient_privilege then null; end;
  reset role;

  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  set local role authenticated;
  payload:=public.pf_admin_past_ads();
  select array_agg(key order by key) into row_keys from jsonb_object_keys(payload->0) key;
  assert row_keys=array['active_excluded','candidates','hidden','id','status','visibility_version'];
  select array_agg(key order by key) into candidate_keys
    from jsonb_object_keys(payload->0->'candidates'->0) key;
  assert candidate_keys=array['advertised_on','deal_type','dong','id','lot','price_text','source','source_ref'];
  assert (select (r->>'active_excluded')::boolean from jsonb_array_elements(payload) r where r->>'id'=g_active::text);
  assert (select (r->>'active_excluded')::boolean from jsonb_array_elements(payload) r where r->>'id'=g_ambiguous::text);
  assert not (select (r->>'active_excluded')::boolean from jsonb_array_elements(payload) r where r->>'id'=g_closed::text);

  version1:=(select r->>'visibility_version' from jsonb_array_elements(payload) r where r->>'id'=g_notours::text);
  perform public.pf_admin_set_past_ad_hidden(g_notours,false,version1);
  reset role;
  assert (select status='not_ours' from public.pf_deal_groups where id=g_notours),'069 status changed';

  set local role authenticated;
  payload:=public.pf_admin_past_ads();
  version1:=(select r->>'visibility_version' from jsonb_array_elements(payload) r where r->>'id'=g_stale::text);
  reset role;
  insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
    values(g_stale,'직방','070-stale-new','전세','합성 가격','송파동','9014-1',month0-interval '24 months');
  set local role authenticated;
  begin perform public.pf_admin_set_past_ad_hidden(g_stale,true,version1); assert false,'stale membership';
  exception when sqlstate 'LR691' then null; end;

  payload:=public.pf_admin_past_ads();
  version1:=(select r->>'visibility_version' from jsonb_array_elements(payload) r where r->>'id'=g_stale::text);
  perform public.pf_admin_set_past_ad_hidden(g_stale,true,version1);
  version2:=(select r->>'visibility_version' from jsonb_array_elements(public.pf_admin_past_ads()) r where r->>'id'=g_stale::text);
  assert version2<>version1;
  begin perform public.pf_admin_set_past_ad_hidden(g_stale,false,version1); assert false,'stale visibility';
  exception when sqlstate 'LR691' then null; end;
  perform public.pf_admin_set_past_ad_hidden(g_stale,false,version2);
  reset role;

  set local role anon;
  assert (select count(*)=5 from public.pf_public_past_ads() where dong<>'오륜동'),'unexpected public count';
  assert (select count(*)=1 and min(advertised_month)=month0
    from public.pf_public_past_ads() where dong='잠실동' and deal_type='전세'),
    'one group row with latest Zigbang month';
  assert exists(select from public.pf_public_past_ads() where dong='삼전동' and advertised_month=month0-interval '23 months');
  assert not exists(select from public.pf_public_past_ads() where dong='삼전동' and advertised_month=month0-interval '24 months');
  assert not exists(select from public.pf_public_past_ads() where advertised_month>month0);
  assert exists(select from public.pf_public_past_ads() where dong='석촌동' and deal_type='월세'),
    'explicit unhide of not_ours';
  assert not exists(select from public.pf_public_past_ads() where dong in ('방이동','문정동','장지동','오금동','거여동','위례동')
    or (dong='오륜동' and deal_type='전세')),
    'active/imported exclusion';
  assert exists(select from public.pf_public_past_ads() where dong='가락동'),'closed listing excluded history';
  assert exists(select from public.pf_public_past_ads() where dong='마천동'),'ended import excluded history';
  assert not exists(select from public.pf_public_past_ads() where dong='풍납동'),'ambiguous group published';
  select array_agg(key order by key) into row_keys
    from jsonb_object_keys((select to_jsonb(r) from public.pf_public_past_ads() r limit 1)) key;
  assert row_keys=array['advertised_month','deal_type','dong'];
  reset role;
  insert into public.pf_past_ad_visibility(group_id,hidden,changed_by) values(g_twin,true,actor);
  assert not exists(select from public.pf_public_past_ads() where dong='잠실동' and deal_type='전세'),'hidden home came back';
end $$;
rollback;
