begin read only;
do $$ declare f text; r text; begin
  assert (select relrowsecurity from pg_class where oid = 'public.pf_listing_notes'::regclass);
  foreach r in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(r,'public.pf_listing_notes','select,insert,update,delete'), r;
  end loop;
  foreach f in array array['pf_admin_listing_notes()','pf_admin_listing_note_add(uuid,text)','pf_admin_listing_note_hide(uuid)'] loop
    assert has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
end $$;
rollback;
