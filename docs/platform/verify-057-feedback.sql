-- 057 checks. Run only on an isolated test database; fixtures are rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare role_name text; i integer; started timestamptz := clock_timestamp(); feedback_id uuid;
begin
  assert (select relrowsecurity from pg_class where oid='public.pf_feedback'::regclass);
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(role_name,'public.pf_feedback','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    assert not has_function_privilege(role_name,'public.pf_feedback_clean(text)','EXECUTE');
  end loop;
  assert not has_function_privilege('anon','public.pf_admin_list_feedback(int,int,uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_feedback_watch_count(timestamptz)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_phone_claim_feedback()','EXECUTE');
  assert public.pf_feedback_clean(E'\t  글\x01자\n ') = '글자';
  assert public.pf_feedback_has_phone('연습 000-000 000');
  assert public.pf_feedback_has_phone('연습 000-0000-0000');
  assert not public.pf_feedback_has_phone('연습 00000000, 000000000000');
  assert not exists (select from public.pf_feedback where created_at>started-interval '1 hour'), 'use an isolated test database';

  execute 'set local role anon';
  begin
    perform public.pf_submit_feedback('praise',E'연습 000-0000\t0000','index');
    assert false, 'phone accepted';
  exception when invalid_parameter_value then assert sqlerrm='FEEDBACK_PHONE'; end;
  perform public.pf_submit_feedback('praise','  의견 시험 문장  ','listing');
  perform public.pf_submit_feedback('incorrect','의견 시험 문장','index');
  for i in 1..59 loop
    perform public.pf_submit_feedback('praise','의견 시험 추가 '||i,'https://example.invalid/listing?id=example');
  end loop;
  begin
    perform public.pf_submit_feedback('praise','상한 확인 문장',null);
    assert false, 'rate limit not enforced';
  exception when invalid_parameter_value then assert sqlerrm='FEEDBACK_RATE_LIMIT'; end;
  execute 'reset role';
  assert (select count(*) from public.pf_feedback where created_at>=started)=60;
  select id into strict feedback_id from public.pf_feedback where content='의견 시험 문장' and source_page='listing';
  assert (select count(*) from public.pf_feedback where created_at>=started and source_page is null)=59;
  begin
    insert into public.pf_feedback(kind,content,created_at) values('praise','연습 00000000000',clock_timestamp());
    assert false, 'table phone check missing';
  exception when check_violation then null; end;

  perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
  execute 'set local role authenticated';
  begin
    perform public.pf_admin_feedback_unread_count();
    assert false, 'non-admin read allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.pf_admin_set_feedback_status(feedback_id,'read');
    assert false, 'non-admin status change allowed';
  exception when insufficient_privilege then null; end;
  execute 'reset role';

  execute 'set local role service_role';
  assert (public.pf_feedback_watch_count(started)->>'count')::int = 60;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  perform set_config('request.jwt.claims','{"role":"authenticated","app_metadata":{"role":"admin"}}',true);
  execute 'set local role authenticated';
  assert (select status from public.pf_admin_list_feedback(p_id=>feedback_id))='unread';
  perform public.pf_admin_set_feedback_status(feedback_id,'read');
  assert (select status from public.pf_admin_list_feedback(p_id=>feedback_id))='read';
  perform public.pf_admin_set_feedback_status(feedback_id,'resolved');
  assert (select status from public.pf_admin_list_feedback(p_id=>feedback_id))='resolved';
  execute 'reset role';

  execute 'set local role service_role';
  assert (public.pf_feedback_watch_count(started)->>'count')::int = 59;
  execute 'reset role';
end $$;
rollback;
