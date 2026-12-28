-- Run after 067. Synthetic records and status changes are rolled back.
begin;
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
do $$
declare target uuid; before_count bigint;
begin
  assert (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid='public.pf_imported_listings'::regclass and conname='pf_imported_listings_status_check')
    like '%waiting%posted%ended%later%';
  assert not has_function_privilege('anon','public.admin_set_imported_listing(uuid,text,uuid)','EXECUTE');
  assert has_function_privilege('authenticated','public.admin_set_imported_listing(uuid,text,uuid)','EXECUTE');
  assert not has_function_privilege('service_role','public.admin_set_imported_listing(uuid,text,uuid)','EXECUTE');
  select count(*) into before_count from public.pf_imported_listings;
  insert into public.pf_imported_listings(source,source_ref,facts,unit_note,checks)
    values ('직방','67000001','{"address":"가상검증동 67-1","transaction_type":"전세","deposit":1000}'::jsonb,
      '101호','[]'::jsonb) returning id into target;
  perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000067',true);
  perform set_config('request.jwt.claims','{"role":"authenticated","app_metadata":{"role":"admin"}}',true);
  execute 'set local role authenticated';
  perform public.admin_set_imported_listing(target,'ended');
  perform public.admin_set_imported_listing(target,'waiting');
  perform public.admin_set_imported_listing(target,'later');
  begin
    perform public.admin_set_imported_listing(target,'skipped');
    assert false, '067 legacy skipped status was accepted';
  exception when invalid_parameter_value then assert sqlerrm='IMPORT_INVALID'; end;
  execute 'reset role';
  assert (select status='later' from public.pf_imported_listings where id=target);
  delete from public.pf_imported_listings where id=target;
  assert (select count(*) from public.pf_imported_listings)=before_count;
  raise notice '067 imported listing triage verify: ok';
end $$;
rollback;
