-- 062 checks. Use an isolated database. Everything is rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare
  admin_id uuid := gen_random_uuid(); office_user uuid := gen_random_uuid(); guest uuid := gen_random_uuid();
  office uuid := gen_random_uuid(); invite uuid := gen_random_uuid(); day_kst date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  rpc text := 'public.building_register_take_quota(uuid,text)';
  t text;
  r text;
begin
  foreach t in array array['building_register_cache','building_register_user_usage','building_register_global_usage'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass);
    foreach r in array array['anon','authenticated'] loop
      assert not has_table_privilege(r,'public.' || t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    end loop;
  end loop;
  assert not has_function_privilege('anon',rpc,'EXECUTE');
  assert not has_function_privilege('authenticated',rpc,'EXECUTE');
  assert has_function_privilege('service_role',rpc,'EXECUTE');
  assert (select prosecdef and proconfig = array['search_path=pg_catalog, public, auth'] from pg_proc where oid = rpc::regprocedure);

  insert into auth.users(id,email,raw_app_meta_data) values
    (admin_id,'verify-admin@example.invalid','{"role":"admin"}'),
    (office_user,'verify-office@example.invalid','{}'), (guest,'verify-guest@example.invalid','{}');
  set local session_replication_role = replica;
  insert into public.pf_offices(id,registration_no,office_name,address,representative,registered_phone,status,created_by,
    registry_status,registry_source,registry_checked_at,documents_checked_by,documents_checked_at,representative_checked_by,representative_checked_at)
  values (office,'VERIFY-062','시험','시험 주소','시험','02-000-0000','active',admin_id,'영업','registrar',now(),admin_id,now(),admin_id,now());
  insert into public.pf_office_invites(id,office_id,role,display_name,token_hash,created_by,expires_at,claimed_by,claimed_at)
  values (invite,office,'대표','시험',replace(invite::text,'-','') || replace(invite::text,'-',''),admin_id,now()+interval '1 day',office_user,now());
  insert into public.pf_office_members(office_id,user_id,role,display_name,invite_id) values (office,office_user,'대표','시험',invite);
  set local session_replication_role = origin;

  assert public.building_register_take_quota(guest,'lookup') = 'forbidden';
  assert public.building_register_take_quota(guest,'upstream') = 'forbidden';
  assert public.building_register_take_quota(office_user,'lookup') = 'allowed';
  assert public.building_register_take_quota(admin_id,'lookup') = 'allowed';
  assert (select used=1 from public.building_register_user_usage where user_id=admin_id and seoul_day=day_kst);
  assert not exists (select from public.building_register_global_usage where seoul_day=day_kst);
  insert into public.building_register_user_usage values (day_kst-1,admin_id,200);
  update public.building_register_user_usage set used=199 where user_id=admin_id and seoul_day=day_kst;
  assert public.building_register_take_quota(admin_id,'lookup') = 'allowed';
  assert public.building_register_take_quota(admin_id,'lookup') = 'user_limit';
  insert into public.building_register_global_usage values (day_kst,7999);
  assert public.building_register_take_quota(office_user,'upstream') = 'allowed';
  assert public.building_register_take_quota(office_user,'upstream') = 'global_limit';
  assert (select used=1 from public.building_register_user_usage where user_id=office_user and seoul_day=day_kst);
  assert public.building_register_take_quota(office_user,'lookup') = 'allowed';
  update public.pf_offices set status='suspended' where id=office;
  assert public.building_register_take_quota(office_user,'upstream') = 'forbidden';
  update public.pf_offices set status='active' where id=office;
  update public.pf_office_members set removed_at=now(), removed_by=admin_id where user_id=office_user;
  assert public.building_register_take_quota(office_user,'lookup') = 'forbidden';
end $$;
rollback;
