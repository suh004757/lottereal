-- Read-only structural checks; behaviour is tested in a disposable cluster.
begin read only;
do $$ declare t text; f text; r text; begin
  foreach t in array array['pf_joint_shares','pf_joint_share_views'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.'||t)::regclass), t;
    foreach r in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(r,'public.'||t,'select,insert,update,delete'), t;
    end loop;
  end loop;
  foreach f in array array['pf_admin_joint_offices()','pf_admin_joint_share(uuid,uuid,boolean)','member_list_joint_shares()','member_answer_joint_share(uuid,boolean)'] loop
    assert has_function_privilege('authenticated','public.'||f,'execute') and not has_function_privilege('anon','public.'||f,'execute'), f;
  end loop;
end $$;
rollback;
