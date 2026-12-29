-- Catalog checks only; no production submission or notification is created.
do $$
declare role_name text; fn regprocedure; submit_fn constant regprocedure := 'public.pf_submit_office_join(text,text,text,text,text,text,text)';
begin
  assert (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.pf_office_join_requests'::regclass);
  assert not exists(select from pg_attribute where attrelid='public.pf_office_join_requests'::regclass and attname='representative' and not attisdropped);
  assert (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='pf_submit_office_join')=1;
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'public.pf_office_join_requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    assert not has_any_column_privilege(role_name,'public.pf_office_join_requests','SELECT,INSERT,UPDATE,REFERENCES');
  end loop;
  foreach fn in array array[submit_fn,'public.pf_admin_list_office_joins(integer,boolean,boolean)'::regprocedure,
    'public.pf_admin_update_office_join(uuid,integer,text,text)'::regprocedure,'public.pf_admin_forget_office_join(uuid,integer)'::regprocedure] loop
    assert (select p.prosecdef and (r.rolsuper or r.rolbypassrls) from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=fn);
    assert has_function_privilege('anon',fn,'EXECUTE')=(fn=submit_fn);
    assert has_function_privilege('authenticated',fn,'EXECUTE');
    assert not has_function_privilege('service_role',fn,'EXECUTE');
  end loop;
  assert not has_function_privilege('anon','public.pf_office_join_watch()','EXECUTE');
  assert not has_function_privilege('anon','public.pf_request_watch_batch_078(timestamptz,timestamptz,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_request_watch_batch_078(timestamptz,timestamptz,text)','EXECUTE');
  assert has_function_privilege('service_role','public.pf_request_watch_batch_078(timestamptz,timestamptz,text)','EXECUTE');
  assert (select indisunique and indisvalid from pg_index where indexrelid='public.pf_office_join_open_pair'::regclass);
  assert exists(select from pg_trigger where tgrelid='public.pf_office_join_requests'::regclass and tgname='pf_office_join_watch' and tgenabled='O');
end $$;
