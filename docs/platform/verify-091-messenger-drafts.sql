begin read only;
do $$ declare f text; t text; r text; begin
  foreach t in array array['pf_messenger_drafts','pf_messenger_draft_items'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass), t;
    foreach r in array array['anon','authenticated','service_role'] loop assert not has_table_privilege(r,'public.'||t,'select,insert,update,delete'), t; end loop;
  end loop;
  foreach f in array array['messenger_draft_add(text,text,text,text,text,text,boolean)','messenger_draft_stored(uuid,text)','messenger_draft_finish(text,text,int,boolean)'] loop
    assert has_function_privilege('service_role','public.'||f,'execute') and not has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  foreach f in array array['pf_admin_messenger_drafts()','pf_admin_messenger_draft_done(uuid,uuid)'] loop
    assert has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  assert exists (select from pg_policies where schemaname = 'storage' and policyname = 'messenger_draft_photos_select' and cmd = 'SELECT');
end $$;
rollback;
