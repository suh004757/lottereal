-- Minimal hosting baseline for an EMPTY disposable PostgreSQL instance.
-- All platform tables/functions are installed from the actual repository SQL.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role supabase_auth_admin nologin;
create schema auth;
create table auth.users(id uuid primary key, raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$$;
grant usage on schema auth to anon, authenticated, service_role;
create schema extensions;
create extension pgcrypto with schema extensions;
create table public.property_listings(
  id uuid primary key default gen_random_uuid(), title text, description text, price numeric, deposit numeric,
  monthly_rent numeric, currency text, property_type text, address text, city text, district text,
  latitude numeric, longitude numeric, images text[], contact_name text, contact_phone text,
  contact_email text, user_id uuid, admin_deleted_at timestamptz, metadata jsonb
);
create table public.inquiries(id uuid primary key default gen_random_uuid(), listing_title text,
  name text, phone text, email text, metadata jsonb, status text, message text,
  created_at timestamptz not null default clock_timestamp(),
  -- The hosted table refuses incomplete rows; keep fixtures honest here too.
  check (phone ~ '^[0-9]{9,11}$' and btrim(listing_title) <> '' and btrim(message) <> ''
    and metadata @> '{"privacy_consent":true}' and metadata ? 'inquiry_type'
    and metadata ? 'source_channel' and metadata ? 'callback_time'));
