-- Roll back 046 to the 042 Google-only signup policy without changing the hook name or ACL.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
declare
  fn regprocedure := to_regprocedure('public.hook_google_signup_only(jsonb)');
  google_result jsonb;
  kakao_result jsonb;
  rejected_result jsonb;
  missing_result jsonb;
  denial jsonb := jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', '구글 또는 카카오 계정으로만 가입할 수 있습니다.'
    )
  );

begin
  perform pg_advisory_xact_lock(46);
  if fn is null then
    raise exception '046 rollback precheck failed: signup hook is missing';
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
    raise exception '046 rollback precheck failed: signup hook mode changed';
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
    raise exception '046 rollback precheck failed: signup hook ACL changed';
  end if;

  google_result := public.hook_google_signup_only(
    '{"user":{"app_metadata":{"provider":"google"}}}'::jsonb
  );
  kakao_result := public.hook_google_signup_only(
    '{"user":{"app_metadata":{"provider":"kakao"}}}'::jsonb
  );
  rejected_result := public.hook_google_signup_only(
    '{"user":{"app_metadata":{"provider":"email"}}}'::jsonb
  );
  missing_result := public.hook_google_signup_only('{"user":{"app_metadata":{}}}'::jsonb);

  if google_result is distinct from '{}'::jsonb
     or kakao_result is distinct from '{}'::jsonb
     or rejected_result is distinct from denial
     or missing_result is distinct from denial then
    raise exception '046 rollback precheck failed: unexpected signup hook behavior';
  end if;
end;
$$;

-- Never delete or relabel recorded consent. Retain its check if needed.
do $$
declare
  current_check text;
begin
  lock table public.pf_members in access exclusive mode;
  select pg_get_constraintdef(oid) into current_check from pg_constraint
  where conrelid = 'public.pf_members'::regclass and conname = 'pf_members_consent_version_check' and convalidated;
  if current_check is distinct from 'CHECK ((consent_version = ANY (ARRAY[''2026-12-25''::text, ''2026-12-25-kakao''::text])))' then
    raise exception '046 rollback precheck failed: unexpected consent check';
  end if;
  if not exists (select 1 from public.pf_members where consent_version = '2026-12-25-kakao') then
    alter table public.pf_members drop constraint pf_members_consent_version_check;
    alter table public.pf_members add constraint pf_members_consent_version_check
      check (consent_version in ('2026-12-25'));
  end if;
end;
$$;

create or replace function public.hook_google_signup_only(event jsonb) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select case when event->'user'->'app_metadata'->>'provider' = 'google' then '{}'::jsonb
    else jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', '구글 계정으로만 가입할 수 있습니다.')) end
$$;

commit;
