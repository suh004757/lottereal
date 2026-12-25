-- 042: new accounts only through Google. Existing accounts keep every sign-in method.
-- After this, set the Auth hook "before user created" to
--   pg-functions://postgres/public/hook_google_signup_only
create function public.hook_google_signup_only(event jsonb) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select case when event->'user'->'app_metadata'->>'provider' = 'google' then '{}'::jsonb
    else jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', '구글 계정으로만 가입할 수 있습니다.')) end
$$;
revoke all on function public.hook_google_signup_only(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_google_signup_only(jsonb) to supabase_auth_admin;
