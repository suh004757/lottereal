-- Minimal Supabase-like baseline for migration 071 in a disposable PostgreSQL instance.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$$;
grant usage on schema auth to anon,authenticated,service_role;

create function public.pf_require_admin() returns uuid language plpgsql stable
set search_path=pg_catalog,public,auth as $$ begin
  if auth.uid() is null or auth.jwt()->'app_metadata'->>'role' is distinct from 'admin' then
    raise exception 'admin required' using errcode='42501';
  end if;
  return auth.uid();
end $$;
revoke all on function public.pf_require_admin() from public,anon,authenticated,service_role;

create table public.property_listings(
  id uuid primary key default gen_random_uuid(), user_id uuid, title text, description text, price numeric,
  deposit numeric, monthly_rent numeric, currency text, property_type text, address text, city text,district text,
  latitude numeric,longitude numeric,images text[],contact_name text,contact_phone text,contact_email text,
  closed_at timestamptz,admin_deleted_at timestamptz,last_verified_at timestamptz
);
alter table public.property_listings enable row level security;
grant select on public.property_listings to anon,authenticated;
create policy property_listings_public_select on public.property_listings for select to anon,authenticated
  using(closed_at is null and admin_deleted_at is null);

create function public.pf_import_value_has_private(value jsonb) returns boolean
language sql immutable as $$ select false $$;
create function public.pf_import_facts_valid(value jsonb) returns boolean
language sql immutable as $$ select jsonb_typeof(value)='object' $$;
create function public.pf_import_checks_valid(value jsonb) returns boolean
language sql immutable as $$ select jsonb_typeof(value)='array' $$;
create table public.pf_imported_listings(
  id uuid primary key default gen_random_uuid(),source text not null default '직방',source_ref text not null,
  facts jsonb not null,unit_note text,checks jsonb not null default '[]',
  status text not null default 'waiting' constraint pf_imported_listings_status_check
    check(status in ('waiting','posted','ended','later')),
  listing_id uuid references public.property_listings(id),imported_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),handled_by uuid,
  check((status='posted' and listing_id is not null) or (status<>'posted' and listing_id is null))
);
alter table public.pf_imported_listings enable row level security;
alter table public.pf_imported_listings force row level security;
revoke all on public.pf_imported_listings from public,anon,authenticated,service_role;

-- Existing 067 path: the full editor links the imported row to the listing id it
-- already owns. 071 must serialize with and preserve this path.
create function public.admin_set_imported_listing(p_id uuid,p_status text,p_listing_id uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.pf_require_admin(); current_status text;
begin
  if p_status not in ('waiting','posted','ended','later') or (p_status='posted')<>(p_listing_id is not null) then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  select status into current_status from public.pf_imported_listings where id=p_id for update;
  if not found then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
  if current_status='posted' then raise exception 'IMPORT_ALREADY_POSTED' using errcode='LR067'; end if;
  update public.pf_imported_listings set status=p_status,listing_id=p_listing_id,
    updated_at=clock_timestamp(),handled_by=actor where id=p_id;
end $$;
revoke all on function public.admin_set_imported_listing(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_set_imported_listing(uuid,text,uuid) to authenticated;

create table public.pf_listing_verifications(
  id uuid primary key default gen_random_uuid(),listing_id uuid not null references public.property_listings(id),
  tier text not null constraint pf_listing_verifications_tier_check
    check(tier in ('site_visit','owner_listed','tenant_listed','withdrawn')),
  intake_channel text,landlord_consent_confirmed boolean not null default false,
  listing_scope text not null default 'unknown',transaction_type text,legal_display jsonb,verification_evidence jsonb,
  tenant_method text,note text,verified_by uuid not null,verified_at timestamptz not null default clock_timestamp(),
  check ((tier = 'withdrawn') = (intake_channel is null))
);
create index pf_verifications_latest on public.pf_listing_verifications(listing_id,verified_at desc,id desc);
alter table public.pf_listing_verifications enable row level security;
revoke all on public.pf_listing_verifications from public,anon,authenticated,service_role;

create function public.pf_verification_is_visible(verification_id uuid,target_listing uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select coalesce((select v.id=verification_id and v.tier<>'withdrawn'
   from public.pf_listing_verifications v join public.property_listings p on p.id=v.listing_id
   where v.listing_id=target_listing and p.closed_at is null and p.admin_deleted_at is null
   order by v.verified_at desc,v.id desc limit 1),false)
$$;
revoke all on function public.pf_verification_is_visible(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.pf_verification_is_visible(uuid,uuid) to anon,authenticated;

create table public.building_register_cache(bjdong_cd text,plat_gb_cd text,bun text,ji text,buildings jsonb,fetched_at timestamptz);
create table public.pf_listing_official_field_evidence(
 verification_id uuid not null references public.pf_listing_verifications(id),field text not null,
 official_value jsonb not null,checked_at timestamptz not null,verified_location text not null,listing_address text,
 primary key(verification_id,field));
alter table public.pf_listing_official_field_evidence enable row level security;
alter table public.pf_listing_official_field_evidence force row level security;
revoke all on public.pf_listing_official_field_evidence from public,anon,authenticated,service_role;
create view public.pf_public_listing_verifications_h1 with(security_barrier=true) as
 select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
 '{}'::jsonb official_field_evidence
 from public.pf_listing_verifications v where public.pf_verification_is_visible(v.id,v.listing_id);
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;

-- Exact relevant H1/memberLegalFacts validation, including floor and management-fee fallback.
create function public.pf_h1_fields_display_valid(d jsonb,tx text) returns boolean
language plpgsql immutable set search_path=pg_catalog as $$
declare k text; v jsonb; n numeric; fee numeric; total numeric:=0; floor_value numeric; total_floors numeric;
begin
  if jsonb_typeof(d) is distinct from 'object' or tx not in ('매매','전세','월세') then return false; end if;
  if (d-array['location','area','use','total_floors','floor','floor_band','move_in','rooms','baths','approved_on',
      'parking','parking_basis','fee','fee_basis','fee_items','fee_unitemized','direction','direction_basis']
      -case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end)<>'{}' then return false; end if;
  foreach k in array array['location','use','move_in','approved_on','parking_basis','fee_basis','direction','direction_basis'] loop
    if jsonb_typeof(d->k) is distinct from 'string' or btrim(d->>k)='' then return false; end if;
  end loop;
  if d->>'location' ~ '[0-9][[:space:]]*호($|실|[^가-힣])' then return false; end if;
  foreach k in array array['area','total_floors','rooms','baths','parking','fee'] ||
    case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end loop
    if jsonb_typeof(d->k) is distinct from 'number' or (d->>k)::numeric<0 then return false; end if;
  end loop;
  if (d?'floor')=(d?'floor_band') then return false; end if;
  total_floors:=(d->>'total_floors')::numeric;
  if total_floors not between 1 and 500 then return false; end if;
  if d?'floor' then
    if jsonb_typeof(d->'floor')<>'number' then return false; end if;
    floor_value:=(d->>'floor')::numeric;
    if floor_value=0 or floor_value>total_floors then return false; end if;
  elsif jsonb_typeof(d->'floor_band')<>'string' or d->>'floor_band' not in ('저층','중층','고층') then return false; end if;
  if d->>'parking_basis' not in ('세대당','건축물대장상 총')
     or d->>'fee_basis' not in ('정액 관리비','사용량에 따라 부과','관리비 없음') then return false; end if;
  fee:=(d->>'fee')::numeric;
  if (d->>'fee_basis'='관리비 없음')<>(fee=0) then return false; end if;
  if d?'fee_unitemized' and (d->'fee_unitemized'<>'true' or d?'fee_items' or d->>'fee_basis'<>'정액 관리비') then return false; end if;
  if d?'fee_items' then
    if jsonb_typeof(d->'fee_items')<>'object' or d->'fee_items'='{}' or d->>'fee_basis'<>'정액 관리비' then return false; end if;
    for k,v in select * from jsonb_each(d->'fee_items') loop
      if k not in ('공용','전기','수도','가스','난방','인터넷','TV','기타') or jsonb_typeof(v)<>'number' then return false; end if;
      n:=(v#>>'{}')::numeric; if n<0 then return false; end if; total:=total+n;
    end loop;
    if total>fee then return false; end if;
  elsif d->>'fee_basis'='정액 관리비' and fee>=10 and not d?'fee_unitemized' then return false; end if;
  return true;
exception when others then return false;
end $$;
revoke all on function public.pf_h1_fields_display_valid(jsonb,text) from public,anon,authenticated,service_role;

create extension pgcrypto;
create function public.admin_set_listing_closed(listing_id uuid,closed boolean) returns void
language plpgsql security definer as $$ begin
  perform public.pf_require_admin();
  update public.property_listings set closed_at=case when $2 then clock_timestamp() end where id=$1;
end $$;
