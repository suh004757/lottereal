-- 058 checks. Everything is rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare a uuid := gen_random_uuid(); office uuid := gen_random_uuid(); issued text; token text := repeat('a1',24);
begin
  assert not has_function_privilege('authenticated','public.claim_office_invite(text)','EXECUTE');
  assert not has_function_privilege('anon','public.claim_office_invite(text,text)','EXECUTE');
  assert has_function_privilege('authenticated','public.claim_office_invite(text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.admin_issue_office_invite(uuid,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.admin_issue_office_invite(uuid,text,text,text)','EXECUTE');
  insert into auth.users(id,email) values (a,'verify-058@example.invalid');
  set local session_replication_role = replica;
  insert into public.pf_offices(id,registration_no,office_name,address,representative,registered_phone,status,created_by,
      documents_checked_by,documents_checked_at,representative_checked_by,representative_checked_at)
    values (office,'VERIFY-058','검증 사무소','서울특별시 송파구 검증로 1','검증인','02-000-0000','invited',a,a,now(),a,now());
  insert into public.pf_office_invites(office_id,role,display_name,token_hash,created_by,expires_at)
    values (office,'소속공인중개사','검증인',encode(sha256(convert_to(token,'UTF8')),'hex'),a,now()+interval '1 day');
  set local session_replication_role = origin;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
  begin
    perform public.claim_office_invite(token,null);
    assert false, 'joined without confirming';
  exception when invalid_parameter_value then null; end;
  assert not exists(select from public.pf_office_members where user_id=a);
  assert public.claim_office_invite(token,'2026-12-28')=office;
  assert (select declaration_version='2026-12-28' and declared_at is not null from public.pf_office_members where user_id=a);
  begin
    perform public.admin_issue_office_invite(office,'중개보조원','검증인','land_seoul');
    assert false, 'an office member issued an invite';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','app_metadata',jsonb_build_object('role','admin'))::text,true);
  begin
    perform public.admin_issue_office_invite(office,'중개보조원','검증인',null);
    assert false, 'invited without a role check';
  exception when invalid_parameter_value then null; end;
  issued := public.admin_issue_office_invite(office,'중개보조원','검증인','land_seoul');
  assert (select role_checked_by_source='land_seoul' and role_checked_at is not null from public.pf_office_invites
    where token_hash=encode(sha256(convert_to(issued,'UTF8')),'hex'));
end $$;
rollback;
