-- Read-only verification for 046. It does not create users or alter Auth settings.
begin;
set transaction read only;
set local statement_timeout = '30s';

do $$
declare
  fn regprocedure := to_regprocedure('public.hook_google_signup_only(jsonb)');
  denial jsonb := jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', '구글 또는 카카오 계정으로만 가입할 수 있습니다.'
    )
  );
begin
  if fn is null then
    raise exception '046 verify failed: signup hook is missing';
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.pf_members'::regclass
      and conname = 'pf_members_consent_version_check' and convalidated
      and pg_get_constraintdef(oid) = 'CHECK ((consent_version = ANY (ARRAY[''2026-12-25''::text, ''2026-12-25-kakao''::text])))'
  ) then
    raise exception '046 verify failed: consent check does not match';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
    where p.oid = fn
      and l.lanname = 'sql'
      and p.provolatile = 'i'
      and not p.prosecdef
      and p.proconfig = array['search_path=pg_catalog']::text[]
  ) then
    raise exception '046 verify failed: signup hook mode changed';
  end if;

  if exists (
       select 1
       from pg_catalog.pg_proc p,
            lateral pg_catalog.aclexplode(
              coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
            ) acl
       where p.oid = fn and acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
     )
     or has_function_privilege('anon', fn, 'EXECUTE')
     or has_function_privilege('authenticated', fn, 'EXECUTE')
     or has_function_privilege('service_role', fn, 'EXECUTE')
     or not has_function_privilege('supabase_auth_admin', fn, 'EXECUTE') then
    raise exception '046 verify failed: signup hook ACL changed';
  end if;

  if public.hook_google_signup_only(
       '{"user":{"app_metadata":{"provider":"google"}}}'::jsonb
     ) is distinct from '{}'::jsonb
     or public.hook_google_signup_only(
       '{"user":{"app_metadata":{"provider":"kakao"}}}'::jsonb
     ) is distinct from '{}'::jsonb
     or public.hook_google_signup_only(
       '{"user":{"app_metadata":{"provider":"email"}}}'::jsonb
     ) is distinct from denial
     or public.hook_google_signup_only(
       '{"user":{"app_metadata":{"provider":"github"}}}'::jsonb
     ) is distinct from denial
     or public.hook_google_signup_only(
       '{"user":{"app_metadata":{}}}'::jsonb
     ) is distinct from denial
     or public.hook_google_signup_only('{}'::jsonb) is distinct from denial
     or public.hook_google_signup_only(null) is distinct from denial then
    raise exception '046 verify failed: provider policy is not fail closed';
  end if;
end;
$$;

rollback;
select '046 kakao signup verify: ok' as result;
