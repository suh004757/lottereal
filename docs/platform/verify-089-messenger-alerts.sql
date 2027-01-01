-- Read-only structural checks; behaviour is tested in a disposable cluster.
begin read only;
do $$ declare f text; begin
  assert has_function_privilege('authenticated','public.pf_admin_messenger_key(text)','execute') and not has_function_privilege('anon','public.pf_admin_messenger_key(text)','execute');
  foreach f in array array['messenger_key()','messenger_alerts(text)','messenger_alerted(text,text,bigint,boolean)'] loop
    assert has_function_privilege('service_role','public.'||f,'execute'), f;
    assert not has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
  assert exists (select from pg_trigger where tgname = 'pf_messenger_wake' and tgenabled = 'O');
  assert exists (select from pg_extension where extname = 'pg_net');
end $$;
rollback;
