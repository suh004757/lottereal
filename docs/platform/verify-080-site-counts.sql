-- Read-only structural checks; behavioral tests use a disposable cluster.
begin read only;
do $$
declare t text; r text;
begin
  foreach t in array array['pf_site_daily','pf_site_day_secret','pf_site_seen'] loop
    assert exists (select from pg_class where oid=('public.'||t)::regclass and relrowsecurity and relforcerowsecurity);
    foreach r in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(r,'public.'||t,'select,insert,update,delete,truncate,references,trigger');
    end loop;
  end loop;
  assert (select count(*) from pg_proc where oid in ('public.pf_count_event(text,text,text)'::regprocedure,
    'public.pf_admin_site_counts(integer)'::regprocedure) and prosecdef and proconfig=array['search_path=pg_catalog'])=2;
  assert has_function_privilege('anon','public.pf_count_event(text,text,text)','execute');
  assert has_function_privilege('authenticated','public.pf_count_event(text,text,text)','execute');
  assert not has_function_privilege('service_role','public.pf_count_event(text,text,text)','execute');
  assert not has_function_privilege('anon','public.pf_admin_site_counts(integer)','execute');
  assert has_function_privilege('authenticated','public.pf_admin_site_counts(integer)','execute');
  assert not has_function_privilege('service_role','public.pf_admin_site_counts(integer)','execute');
end $$;
rollback;
