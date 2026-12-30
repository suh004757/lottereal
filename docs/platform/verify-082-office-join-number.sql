-- Read-only structural checks; behavioral tests use a disposable cluster.
begin read only;
do $$ declare fn constant regprocedure := 'public.pf_submit_office_join(text,text,text,text,text,text,text)'; begin
  assert (select prosecdef and prosrc like '%between 5 and 30%' from pg_proc where oid=fn);
  assert has_function_privilege('anon',fn,'execute') and has_function_privilege('authenticated',fn,'execute');
  assert not has_function_privilege('service_role',fn,'execute');
  assert (select convalidated and pg_get_constraintdef(oid) like '%30%' from pg_constraint
    where conrelid='public.pf_office_join_requests'::regclass and conname='pf_office_join_requests_registration_no_check');
end $$;
rollback;
