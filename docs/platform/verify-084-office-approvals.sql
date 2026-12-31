-- Read-only structural checks; behaviour is tested in a disposable cluster.
begin read only;
do $$ declare f text; begin
  foreach f in array array['member_request_listing(jsonb,uuid)','member_list_listing_requests()',
    'member_decide_listing_request(uuid,boolean,text)','member_withdraw_listing_request(uuid)',
    'member_list_office_people()','member_remove_colleague(uuid)'] loop
    assert (select prosecdef and proconfig is not null from pg_proc where oid = ('public.'||f)::regprocedure), f;
    assert has_function_privilege('authenticated','public.'||f,'execute'), f;
    assert not has_function_privilege('anon','public.'||f,'execute'), f;
    assert not has_function_privilege('service_role','public.'||f,'execute'), f;
  end loop;
  assert (select relrowsecurity from pg_class where oid = 'public.pf_member_listing_drafts'::regclass);
  assert not has_table_privilege('authenticated','public.pf_member_listing_drafts','select,insert,update,delete');
  assert not has_table_privilege('anon','public.pf_member_listing_drafts','select,insert,update,delete');
end $$;
rollback;
