-- Read-only structural checks; behaviour is tested in a disposable cluster.
begin read only;
do $$ declare t text; f text; r text; begin
  foreach t in array array['pf_inquiry_links','pf_inquiry_messages'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass), t;
    foreach r in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(r,'public.'||t,'select,insert,update,delete'), t;
    end loop;
  end loop;
  foreach f in array array['pf_submit_inquiry_with_link(uuid,text,text,text,jsonb)','pf_inquiry_read(text)','pf_inquiry_write(text,text)'] loop
    assert has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  foreach f in array array['pf_admin_inquiry_thread(uuid)','pf_admin_inquiry_answer(uuid,text,text)','pf_admin_inquiry_link(uuid)'] loop
    assert has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  foreach f in array array['pf_inquiry_issue_link(uuid,uuid)','pf_inquiry_messages_json(uuid)','pf_inquiry_by_token(text)'] loop
    assert not has_function_privilege('anon','public.'||f,'execute') and not has_function_privilege('authenticated','public.'||f,'execute'), f;
  end loop;
end $$;
rollback;
