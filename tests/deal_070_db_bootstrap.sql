-- Minimal Supabase-like baseline for disposable 069 + 070 PostgreSQL tests.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$$;
grant usage on schema auth to anon,authenticated,service_role;
create function public.pf_require_admin() returns uuid
language plpgsql stable set search_path=pg_catalog,public,auth as $$
begin
  if auth.uid() is null or auth.jwt()->'app_metadata'->>'role' is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  return auth.uid();
end $$;
revoke all on function public.pf_require_admin() from public,anon,authenticated,service_role;
create function public.pf_import_value_has_private(value jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog as $$
declare k text; v jsonb; scalar text;
begin
  if value is null then return false; end if;
  if jsonb_typeof(value)='object' then
    for k,v in select key,val from jsonb_each(value) e(key,val) loop
      if lower(regexp_replace(k,'[^a-zA-Z가-힣]','','g')) in
        ('name','clientname','customername','contactname','tenantname','ownername','phone','phonenumber',
         'clientphone','customerphone','contactphone','mobile','tel','이름','성명','고객명','연락처','전화','전화번호','휴대폰')
         or public.pf_import_value_has_private(v) then return true; end if;
    end loop;
  elsif jsonb_typeof(value)='array' then
    for v in select x from jsonb_array_elements(value) a(x) loop
      if public.pf_import_value_has_private(v) then return true; end if;
    end loop;
  elsif jsonb_typeof(value) in ('string','number') then
    scalar:=normalize(value #>> '{}',NFKC);
    if scalar ~ '(^|[^0-9])[0-9]([[:space:]().-]*[0-9]){8,12}([^0-9]|$)' then return true; end if;
  end if;
  return false;
end $$;
revoke all on function public.pf_import_value_has_private(jsonb) from public,anon,authenticated,service_role;

create table public.property_listings(
  id uuid primary key default gen_random_uuid(), property_type text, address text,
  closed_at timestamptz, admin_deleted_at timestamptz
);
create table public.pf_imported_listings(
  id uuid primary key default gen_random_uuid(), source text not null default '직방',
  source_ref text not null default gen_random_uuid()::text, facts jsonb not null,
  status text not null check(status in ('waiting','posted','ended','later'))
);
