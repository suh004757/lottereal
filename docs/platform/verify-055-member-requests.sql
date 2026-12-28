-- 055 checks on the actual migration schema. Everything is rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
  t text; seek_token text; owner_token text; result jsonb;
begin
  foreach t in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(t,'public.pf_member_requests','SELECT,INSERT,UPDATE,DELETE'), 'table is closed';
    assert not has_function_privilege(t,'public.pf_member_request_payload(uuid)','EXECUTE'), 'helper is closed';
  end loop;
  assert not has_function_privilege('anon','public.member_save_request(text)','EXECUTE');
  assert not has_function_privilege('anon','public.member_my_requests()','EXECUTE');
  assert not has_function_privilege('anon','public.member_forget_request(uuid)','EXECUTE');
  update public.pf_request_status_config set enabled=true;
  update public.pf_seek_config set enabled=true;
  insert into auth.users(id,email) values (a,'verify-055-a@example.invalid'),(b,'verify-055-b@example.invalid'),(outsider,'verify-055-c@example.invalid');
  insert into public.pf_members(user_id,consent_version) values (a,'2026-12-25-kakao'),(b,'2026-12-25-kakao');
  execute 'set local role anon';
  seek_token := public.pf_submit_seek_with_status('매매',array['잠실동'],23456,null,'2개','빨리','{}','01000000955','검증용 이름','seek-2026-12-27',null)->>'token';
  owner_token := public.pf_submit_listing_request_with_status('매매','아파트','검증용 비공개 주소','잠실동',34567,null,null,null,null,'검증용 비공개 메모','검증용 이름','01000000956','소유자',true,true)->>'token';
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider)::text,true);
  execute 'set local role authenticated';
  begin
    perform public.member_save_request(seek_token);
    assert false, 'account without membership saved a link';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
  execute 'set local role authenticated';
  assert public.member_my_requests()='[]'::jsonb, 'starts empty';
  assert not public.member_save_request(repeat('0',64)) and not public.member_save_request('x') and not public.member_save_request(null), 'unknown links';
  assert public.member_save_request(seek_token) and public.member_save_request(seek_token) and public.member_save_request(owner_token), 'save is repeatable';
  result := public.member_my_requests();
  assert jsonb_array_length(result)=2, 'both kinds are listed once';
  assert result @> jsonb_build_array(public.pf_request_status_read(seek_token)) and result @> jsonb_build_array(public.pf_request_status_read(owner_token)), 'same answer as the link';
  assert result::text !~ '검증용|0100000095', 'no contact details, address or memo';
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',b::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',b)::text,true);
  execute 'set local role authenticated';
  assert public.member_my_requests()='[]'::jsonb, 'another member sees nothing';
  assert not public.member_forget_request((result->0->>'link_id')::uuid), 'another member cannot disconnect it';
  execute 'reset role';

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a)::text,true);
  assert jsonb_array_length(public.member_my_requests())=2, 'still connected';
  assert public.member_forget_request((select id from public.pf_request_status_links where token_hash=sha256(convert_to(seek_token,'UTF8')))), 'own connection goes';
  assert jsonb_array_length(public.member_my_requests())=1 and public.pf_request_status_read(seek_token) is not null, 'the link itself still works';
  assert public.member_save_request(seek_token), 'and can be saved again';
  update public.pf_request_status_links set cancelled_at=clock_timestamp() where token_hash=sha256(convert_to(owner_token,'UTF8'));
  assert jsonb_array_length(public.member_my_requests())=1 and not public.member_save_request(owner_token), 'cancelled link disappears';
  delete from public.pf_seek_requests where phone='01000000955';
  assert public.member_my_requests()='[]'::jsonb, 'deleted request disappears';
  assert (select count(*) from public.pf_member_requests where user_id=a)=1, 'row went with the request';
  delete from public.pf_members where user_id=a;
  assert not exists (select from public.pf_member_requests where user_id=a), 'withdrawal removes the connection';
end $$;
rollback;
