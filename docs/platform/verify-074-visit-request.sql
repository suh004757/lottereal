begin read only;
do $$
begin
  assert public.pf_visit_enabled() = false, 'verify before enabling';
  assert exists(select from pg_trigger where tgrelid='public.pf_visit_requests'::regclass and tgname='pf_visit_watch' and tgenabled='O');
  assert not has_table_privilege('anon','public.pf_visit_requests','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('anon','public.pf_visit_config','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('anon','public.pf_visit_audit','SELECT,INSERT,UPDATE,DELETE');
  assert has_function_privilege('anon','public.pf_submit_visit_with_status(uuid,date[],text[],text,text)','EXECUTE');
  assert has_function_privilege('service_role','public.pf_visit_forget(boolean)','EXECUTE');
  assert not has_function_privilege('anon','public.pf_visit_forget(boolean)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_visit_forget(boolean)','EXECUTE');
  assert not has_table_privilege('service_role','public.pf_visit_requests','SELECT,INSERT,UPDATE,DELETE');
  assert has_function_privilege('anon','public.pf_visit_status_read(text)','EXECUTE');
  assert has_function_privilege('anon','public.pf_visit_status_change(text,integer,text,date[],text[])','EXECUTE');
  assert not has_function_privilege('anon','public.pf_admin_list_visits(integer)','EXECUTE');
  assert not has_function_privilege('anon','public.pf_admin_update_visit(uuid,integer,date,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.pf_visit_offer(uuid)','EXECUTE');
  assert public.pf_visit_status_read(repeat('0',64)) is null;
end $$;
rollback;
