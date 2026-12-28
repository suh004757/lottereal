-- Structural checks for 069. Run after apply on an isolated database.
begin;
set local plpgsql.check_asserts=on;
do $$
declare role_name text; result_type text;
begin
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_deal_groups'::regclass);
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_deal_candidates'::regclass);
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'public.pf_deal_groups','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.pf_deal_candidates','SELECT,INSERT,UPDATE,DELETE');
  end loop;
  assert has_function_privilege('anon','public.pf_public_brokered_homes()','execute');
  assert has_function_privilege('authenticated','public.pf_public_brokered_homes()','execute');
  assert not has_function_privilege('service_role','public.pf_public_brokered_homes()','execute');
  assert not has_function_privilege('anon','public.pf_admin_deal_groups()','execute');
  assert has_function_privilege('authenticated','public.pf_admin_deal_groups()','execute');
  assert to_regprocedure('public.pf_admin_judge_deal(uuid,text,date,text,text)') is null;
  assert has_function_privilege('authenticated','public.pf_admin_judge_deal(uuid,text,date,text,text,uuid[])','execute');
  assert not has_function_privilege('anon','public.pf_admin_judge_deal(uuid,text,date,text,text,uuid[])','execute');
  select pg_get_function_result('public.pf_public_brokered_homes()'::regprocedure) into result_type;
  assert result_type='TABLE(dong text, home_type text, deal_type text, area_band text, deal_month date)',result_type;
  assert (select count(*)=9 from information_schema.columns
    where table_schema='public' and table_name='pf_deal_candidates'
      and column_name in ('id','group_id','source','source_ref','deal_type','price_text','dong','lot','advertised_on'));
end $$;
rollback;
