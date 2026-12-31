-- Read-only structural checks; behaviour is tested in a disposable cluster.
begin read only;
do $$ declare t text; f text; begin
  foreach t in array array['pf_messenger_links','pf_messenger_codes','pf_messenger_log'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass), t;
    assert not has_table_privilege('authenticated','public.'||t,'select,insert,update,delete'), t;
    assert not has_table_privilege('service_role','public.'||t,'select,insert,update,delete'), t;
  end loop;
  foreach f in array array['messenger_link(text,text,text)','messenger_act(text,text,text,uuid)'] loop
    assert has_function_privilege('service_role','public.'||f,'execute'), f;
    assert not has_function_privilege('authenticated','public.'||f,'execute'), f;
    assert not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  assert has_function_privilege('authenticated','public.pf_admin_messenger(text)','execute');
  assert not has_function_privilege('anon','public.pf_admin_messenger(text)','execute');
end $$;
rollback;
