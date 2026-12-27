-- Read-only installation checks. Behavioral checks live in the disposable DB test.
begin read only;
do $$
declare r text; t text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    foreach t in array array['pf_phone_devices','pf_phone_links','pf_phone_config','pf_phone_intro_seen'] loop
      if has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass)
        then raise exception '054 exposed table: %/%',r,t; end if;
    end loop;
  end loop;
  if has_function_privilege('anon','public.pf_phone_admin_link(text)','execute')
     or has_function_privilege('authenticated','public.pf_phone_claim(jsonb)','execute')
     or has_function_privilege('anon','public.pf_phone_ready(uuid)','execute')
     or has_function_privilege('service_role','public.pf_phone_register(text,text,text,text)','execute')
     or not has_function_privilege('anon','public.pf_phone_register(text,text,text,text)','execute')
     or not has_function_privilege('service_role','public.pf_phone_claim(jsonb)','execute')
     or not has_function_privilege('authenticated','public.pf_phone_admin_disable(text)','execute')
     or not exists(select from pg_trigger where tgname='pf_phone_on_stop' and tgenabled='O')
     or not exists(select from public.pf_phone_config where singleton) then
    raise exception '054 grants, stop trigger, or configuration incorrect';
  end if;
end $$;
select '054 phone alert verify: ok';
commit;
