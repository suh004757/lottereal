-- Read-only structural checks; behavioral tests use a disposable cluster.
begin read only;
do $$ begin
  assert (select prosecdef and proconfig=array['search_path=pg_catalog'] from pg_proc
    where oid='public.pf_admin_site_marks(boolean)'::regprocedure);
  assert has_function_privilege('authenticated','public.pf_admin_site_marks(boolean)','execute');
  assert not has_function_privilege('anon','public.pf_admin_site_marks(boolean)','execute');
  assert not has_function_privilege('service_role','public.pf_admin_site_marks(boolean)','execute');
end $$;
rollback;
