begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'H1 fields verify failed: %', label; end if;
end $$;

select pg_temp.check(to_regprocedure('public.pf_h1_fields_ready()') is not null, 'readiness function');
select pg_temp.check(public.pf_h1_fields_ready(), 'readiness true');

create function pg_temp.legacy_own() returns jsonb language sql immutable as $$
  select '{"location":"서울 송파구 잠실동 40, 단일동","area":39,"use":"공동주택","floor":3,"total_floors":8,"move_in":"즉시","rooms":2,"baths":1,"approved_on":"2011-01-01","parking":1,"fee":0,"fee_basis":"관리비 없음","direction":"남향","direction_basis":"거실","deposit":0,"rent":90}'::jsonb;
$$;
create function pg_temp.enhanced_own() returns jsonb language sql immutable as $$
  select (pg_temp.legacy_own() || '{"parking":1.2,"parking_basis":"세대당","fee":25,"fee_basis":"정액 관리비","fee_items":{"공용":15,"전기":6,"수도":4}}'::jsonb);
$$;

-- legacy own: old rows remain readable, but cannot pass the new-write validator.
select pg_temp.check(public.pf_h1_display_valid(pg_temp.legacy_own(),'월세'), 'legacy own read');
select pg_temp.check(not public.pf_h1_fields_display_valid(pg_temp.legacy_own(),'월세'), 'legacy own new write rejected');

-- enhanced own: exact member rules and copy inputs.
select pg_temp.check(public.pf_h1_display_valid(pg_temp.enhanced_own(),'월세'), 'enhanced own public validator');
select pg_temp.check(public.pf_h1_fields_display_valid(pg_temp.enhanced_own(),'월세'), 'enhanced own strict validator');
select pg_temp.check(public.pf_h1_fields_display_valid((pg_temp.enhanced_own() - 'floor') || '{"floor_band":"고층"}'::jsonb,'월세'), 'enhanced own floor band');
select pg_temp.check(not public.pf_h1_fields_display_valid(pg_temp.enhanced_own() - 'parking_basis','월세'), 'enhanced own partial rejected');
select pg_temp.check(not public.pf_h1_fields_display_valid(pg_temp.enhanced_own() || '{"fee_items":{"공용":26}}'::jsonb,'월세'), 'enhanced own fee total rejected');
select pg_temp.check(public.pf_h1_fields_display_valid((pg_temp.enhanced_own() - 'fee_items') || '{"fee_unitemized":true}'::jsonb,'월세'), 'enhanced own unitemized reason flag');
select pg_temp.check(not public.pf_h1_fields_display_valid((pg_temp.enhanced_own() - 'fee_items' - 'fee_unitemized'),'월세'), 'enhanced own missing fee items rejected');

-- member: when P2 is present, its original stripped call remains valid. Dynamic
-- SQL keeps this same verification runnable before P2 is installed.
do $$ declare ok boolean; begin
  if to_regprocedure('public.pf_member_display_valid(jsonb,text)') is not null then
    execute 'select public.pf_member_display_valid(pg_temp.enhanced_own(),''월세'')' into ok;
    if ok is not true then raise exception 'H1 fields verify failed: member compatibility'; end if;
  end if;
end $$;

select 'H1 fields verify: ok' as result;
rollback;
