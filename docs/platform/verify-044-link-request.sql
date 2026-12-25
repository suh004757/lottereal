-- Read-only ACL checks and a synthetic non-admin call. No inventory writes.
begin;
do $$
declare
  fn regprocedure := 'public.pf_admin_link_listing_request(uuid,uuid)'::regprocedure;
begin
  if has_function_privilege('anon', fn, 'EXECUTE')
     or has_function_privilege('service_role', fn, 'EXECUTE')
     or not has_function_privilege('authenticated', fn, 'EXECUTE')
     or not (select prosecdef from pg_proc where oid = fn) then
    raise exception '044 unexpected function privileges';
  end if;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000044', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000044","role":"authenticated","app_metadata":{}}', true);
do $$
begin
  perform public.pf_admin_link_listing_request(null, null);
  raise exception '044 non-admin request was accepted';
exception when insufficient_privilege then
  if sqlerrm <> 'admin required' then raise; end if;
end;
$$;
rollback;
select '044 link request verify: ok' as result;
