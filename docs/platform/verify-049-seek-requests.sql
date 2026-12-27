-- Run against an isolated test database. All fixtures are rolled back.
begin;
do $$
begin
  assert not public.pf_seek_enabled(), 'default must be off';
  assert not has_table_privilege('anon','public.pf_seek_requests','SELECT');
  assert not has_table_privilege('authenticated','public.pf_seek_requests','SELECT');
  assert has_column_privilege('anon','public.pf_listing_requests','seek_public_id','INSERT');
  assert not has_column_privilege('anon','public.pf_listing_requests','seek_public_id','SELECT');
  assert not has_function_privilege('anon','public.pf_admin_list_seeks(text,int,uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','public.pf_request_watch_batch(timestamptz,timestamptz,text)','EXECUTE');
end $$;
set local role anon;
do $$
begin
  begin
    perform public.pf_submit_seek('전세',array['잠실동'],15000,null,'2개','3개월 안','{}','01000000000',null,'seek-2026-12-27',null);
    raise exception 'accepted while disabled';
  exception when sqlstate '55000' then null;
  end;
end $$;
reset role;
update public.pf_seek_config set enabled = true;
set local role anon;
select public.pf_submit_seek('전세',array['잠실동'],15000,null,'2개','3개월 안','{}','01000000000',null,'seek-2026-12-27',null);
select public.pf_submit_seek('전세',array['잠실동'],15000,null,'2개','3개월 안','{}','01000000000',null,'seek-2026-12-27',null);
select public.pf_submit_seek('전세',array['잠실동'],16000,null,'2개','3개월 안','{}','01000000000',null,'seek-2026-12-27','seek-public-2026-12-27');
do $$
begin
  assert not exists (select from public.pf_public_seeks());
  begin
    perform public.pf_submit_seek('전세',array['허용되지 않음'],15000,null,'2개','3개월 안','{}','01000000000',null,'seek-2026-12-27',null);
    raise exception 'accepted unknown place';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.pf_seek_requests where phone='01000000000')=2;
  begin
    update public.pf_seek_requests set approved_at=now() where phone='01000000000' and publication_consent_version is null;
    raise exception 'approved without consent';
  exception when check_violation then null;
  end;
  perform set_config('seek.test_id',(select id::text from public.pf_seek_requests where phone='01000000000' and publication_consent_version is not null),true);
end $$;
set local role authenticated;
do $$
begin
  begin
    perform public.pf_admin_list_seeks();
    raise exception 'ordinary authenticated user read originals';
  exception when insufficient_privilege then null;
  end;
end $$;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000049';
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000049","app_metadata":{"role":"admin"}}';
select public.pf_admin_update_seek(current_setting('seek.test_id')::uuid,'publish');
reset role;
set local role anon;
do $$
declare j jsonb;
begin
  select to_jsonb(p) into strict j from public.pf_public_seeks() p;
  assert (select count(*) from jsonb_object_keys(j)) = 8;
  assert not (j ?| array['phone','name','created_at','approved_at','public_id']);
  assert (j->>'id') <> current_setting('seek.test_id');
end $$;
reset role;
update public.pf_seek_requests set approved_at=now()-interval '31 days' where id=current_setting('seek.test_id')::uuid;
set local role anon;
do $$ begin assert not exists (select from public.pf_public_seeks()); end $$;
reset role;
update public.pf_seek_requests set approved_at=now() where id=current_setting('seek.test_id')::uuid;
set local role authenticated;
select public.pf_admin_update_seek(current_setting('seek.test_id')::uuid,'remove');
reset role;
set local role anon;
do $$ begin assert not exists (select from public.pf_public_seeks()); end $$;
reset role;
do $$ begin
  assert (select count(*) from public.pf_seek_audit where request_id=current_setting('seek.test_id')::uuid)=3;
  assert (select count(*) from public.pf_request_watch_events where event_kind='seek_request') >= 2;
end $$;
insert into public.pf_alert_recipients(label,display_name,status,connected_at)
values ('seek_verify','검증','active',now()-interval '1 second');
set local role service_role;
do $$
declare item jsonb;
begin
  select e into strict item from jsonb_array_elements(
    public.pf_request_watch_batch(now(),now(),'seek_verify')->'details') e
    where e->>'id' = current_setting('seek.test_id');
  assert item->>'kind' = 'seek_request';
  assert item->>'transaction_type' = '전세';
  assert item->>'rooms' = '2개';
  assert not (item ?| array['phone','name','public_id','needs','message']);
end $$;
reset role;
rollback;
select '049 seek requests verify: ok' as result;
