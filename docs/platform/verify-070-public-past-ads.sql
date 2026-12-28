-- Structural and privilege checks for 070. Run after apply on an isolated database.
begin;
set local plpgsql.check_asserts=on;
do $$
declare result_type text; role_name text;
begin
  assert (select relrowsecurity and relforcerowsecurity from pg_class
    where oid='public.pf_past_ad_visibility'::regclass);
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'public.pf_past_ad_visibility','SELECT,INSERT,UPDATE,DELETE');
  end loop;
  assert has_function_privilege('anon','public.pf_public_past_ads()','execute');
  assert has_function_privilege('authenticated','public.pf_public_past_ads()','execute');
  assert not has_function_privilege('service_role','public.pf_public_past_ads()','execute');
  assert not has_function_privilege('anon','public.pf_public_brokered_homes()','execute');
  assert not has_function_privilege('authenticated','public.pf_public_brokered_homes()','execute');
  assert not has_function_privilege('anon','public.pf_admin_past_ads()','execute');
  assert has_function_privilege('authenticated','public.pf_admin_past_ads()','execute');
  assert not has_function_privilege('anon','public.pf_admin_set_past_ad_hidden(uuid,boolean,text)','execute');
  assert has_function_privilege('authenticated','public.pf_admin_set_past_ad_hidden(uuid,boolean,text)','execute');
  assert not has_function_privilege('authenticated','public.pf_past_ad_visibility_version(uuid)','execute');
  assert not has_function_privilege('authenticated','public.pf_past_ad_active_excluded(uuid)','execute');
  assert not has_function_privilege('authenticated','public.pf_past_ad_address_key(text)','execute');
  assert (select proargnames=array['p_group_id','p_hidden','p_visibility_version']::text[]
    from pg_proc where oid='public.pf_admin_set_past_ad_hidden(uuid,boolean,text)'::regprocedure);
  select pg_get_function_result('public.pf_public_past_ads()'::regprocedure) into result_type;
  assert result_type='TABLE(dong text, deal_type text, advertised_month date)',result_type;
end $$;
rollback;
