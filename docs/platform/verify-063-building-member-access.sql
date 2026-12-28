-- Run on an isolated database after applying 062 and 063. No data is kept.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  guest uuid := gen_random_uuid(); admin_id uuid := gen_random_uuid(); pass uuid;
  day_kst date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  rpc text := 'public.building_register_access(uuid,text,uuid)';
  cache text := 'public.building_register_title_cache(text,text,text,text,jsonb)';
  who text;
begin
  foreach who in array array['anon','authenticated'] loop
    assert not has_function_privilege(who,rpc,'EXECUTE');
    assert not has_function_privilege(who,cache,'EXECUTE');
    assert not has_table_privilege(who,'public.building_register_settings','SELECT,UPDATE');
    assert not has_table_privilege(who,'public.building_register_continuations','SELECT,INSERT');
  end loop;
  assert has_function_privilege('service_role',rpc,'EXECUTE');
  assert has_function_privilege('service_role',cache,'EXECUTE');
  assert not (select customer_enabled from public.building_register_settings);
  insert into auth.users(id,email,raw_app_meta_data) values
    (guest,'verify063-customer@example.invalid','{}'),(admin_id,'verify063-admin@example.invalid','{"role":"admin"}');
  insert into public.pf_members(user_id,display_name,consent_version) values(guest,'시험','2026-12-25-kakao');
  assert public.building_register_access(guest,'lookup')->>'code' = 'disabled';
  assert public.building_register_access(gen_random_uuid(),'lookup')->>'code' = 'forbidden';
  update public.building_register_settings set customer_enabled=true;
  assert public.building_register_access(guest,'legacy')->>'code' = 'forbidden';
  for i in 1..10 loop
    pass := (public.building_register_access(guest,'lookup')->>'ticket')::uuid;
    assert pass is not null;
  end loop;
  assert public.building_register_access(guest,'lookup')->>'code' = 'user_limit';
  assert public.building_register_access(admin_id,'continue',pass)->>'code' = 'expired';
  for i in 1..4 loop
    assert public.building_register_access(guest,'continue',pass)->>'code' = 'allowed';
  end loop;
  assert public.building_register_access(guest,'continue',pass)->>'code' = 'expired';
  insert into public.building_register_user_usage values(day_kst,admin_id,199);
  assert public.building_register_access(admin_id,'lookup')->>'code' = 'allowed';
  assert public.building_register_access(admin_id,'lookup')->>'code' = 'user_limit';
  insert into public.building_register_global_usage values(day_kst,7999) on conflict(seoul_day) do update set used=7999;
  assert public.building_register_access(guest,'upstream')->>'code' = 'allowed';
  assert public.building_register_access(guest,'upstream')->>'code' = 'global_limit';
  assert public.building_register_access(guest,'lookup')->>'code' = 'global_limit';
  assert public.building_register_access(admin_id,'upstream')->>'code' = 'allowed';
  update auth.users set banned_until=now()+interval '1 day' where id=guest;
  assert public.building_register_access(guest,'lookup')->>'code' = 'forbidden';
  update auth.users set banned_until=null where id=guest;
  update public.pf_members set deletion_requested_at=now() where user_id=guest;
  assert public.building_register_access(guest,'lookup')->>'code' = 'forbidden';
end $$;
rollback;
