begin read only;
do $$ begin
  assert to_regprocedure('public.pf_visit_forget(boolean)') is null;
  assert has_function_privilege('authenticated','public.pf_admin_forget_visit(uuid,integer)','EXECUTE');
  assert not has_function_privilege('anon','public.pf_admin_forget_visit(uuid,integer)','EXECUTE');
  assert not has_function_privilege('service_role','public.pf_admin_forget_visit(uuid,integer)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_visit_is_finished(text,date[],date,date)','EXECUTE');
  assert not has_table_privilege('authenticated','public.pf_visit_requests','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('authenticated','public.pf_visit_audit','SELECT,INSERT,UPDATE,DELETE');
  assert to_regprocedure('public.pf_visit_status_read(text)') is not null;
  assert to_regprocedure('public.pf_submit_visit_with_status(uuid,date[],text[],text,text)') is not null;
end $$;
rollback;
