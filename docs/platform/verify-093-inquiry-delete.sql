begin read only;
do $$ declare r text; begin
  assert (select relrowsecurity from pg_class where oid = 'public.pf_inquiry_deletions'::regclass);
  foreach r in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(r,'public.pf_inquiry_deletions','select,insert,update,delete'), r;
  end loop;
  assert has_function_privilege('authenticated','public.pf_admin_inquiry_delete(uuid)','execute')
    and not has_function_privilege('anon','public.pf_admin_inquiry_delete(uuid)','execute');
  -- Everything hanging off an inquiry must go with it.
  assert not exists (select from pg_constraint where contype='f' and confrelid='public.inquiries'::regclass and confdeltype <> 'c');
end $$;
rollback;
