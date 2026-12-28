begin read only;
do $$
declare role_name text;
begin
  assert (select not checkpoint_enabled from public.pf_request_status_config where singleton), 'checkpoint starts closed';
  assert not public.pf_request_checkpoint_enabled();
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_request_checkpoints'::regclass);
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'public.pf_request_checkpoints','select,insert,update,delete');
    assert not has_function_privilege(role_name,'public.pf_request_status_payload(text,uuid)','execute');
    assert not has_function_privilege(role_name,'public.pf_request_status_payload_053(text,uuid)','execute');
    assert has_function_privilege(role_name,'public.pf_admin_request_checkpoint_save(text,uuid,text,date)','execute') = (role_name='authenticated');
    assert has_function_privilege(role_name,'public.pf_admin_request_checkpoint_queue()','execute') = (role_name='authenticated');
  end loop;
  assert public.pf_request_status_read('incorrect') is null;
end $$;
rollback;
