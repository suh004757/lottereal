-- SQL Editor only. Keep public features OFF. Never run as a background job.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regclass('public.property_listings') is null or to_regclass('auth.users') is null
    or not exists(select from pg_extension where extname='pgcrypto')
    or not exists(select from pg_attribute where attrelid=to_regclass('public.property_listings') and attname='closed_at' and not attisdropped) then
    raise exception 'M1 prerequisite missing';
  end if;
  if exists(select from (values ('public.pf_listing_requests'),('public.pf_listing_verifications'),('public.pf_request_audit'),('public.pf_members'),('public.pf_favorites'),('public.pf_tenancies'),('public.pf_invites'),('public.pf_repair_requests'),('public.pf_repair_events'),('public.pf_channel_monthly'),('public.pf_intake_items'),('public.pf_public_listing_verifications_h1'),('public.pf_public_listing_verifications')) as names(name) where to_regclass(name) is not null) then
    raise exception 'M1 existing or partially installed; reconcile manually';
  end if;
end $$;

-- 033_pf_listing_requests
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_listing_requests (
  id uuid primary key default gen_random_uuid(),
  transaction_type text not null check (transaction_type in ('매매', '전세', '월세', '단기임대')),
  property_type text not null check (property_type in ('아파트', '빌라', '오피스텔', '주택', '사무실', '상가', '기타')),
  address_text text not null check (char_length(address_text) between 5 and 200 and char_length(btrim(address_text)) >= 5),
  district text not null check (char_length(district) between 1 and 30 and btrim(district) <> ''),
  price_manwon bigint check (price_manwon >= 0),
  deposit_manwon bigint check (deposit_manwon >= 0),
  monthly_rent_manwon bigint check (monthly_rent_manwon >= 0),
  available_from date,
  area_m2 numeric(7,2) check (area_m2 > 0 and area_m2 <> 'NaN'::numeric),
  description text check (char_length(description) <= 1000),
  owner_name text check (char_length(owner_name) between 1 and 30 and btrim(owner_name) <> ''),
  owner_phone text check (owner_phone ~ '^[0-9]{9,11}$'),
  owner_role text not null check (owner_role in ('소유자', '소유자 가족', '거주 임차인')),
  privacy_consent boolean not null check (privacy_consent is true),
  brokerage_consent boolean not null check (brokerage_consent is true),
  source text not null default 'platform-request' check (source in ('platform-request', 'relist')),
  tenancy_id uuid,
  status text not null default 'new' check (status in ('new', 'reviewing', 'published', 'rejected')),
  reject_reason text check (char_length(reject_reason) <= 300),
  published_listing_id uuid references public.property_listings(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  terminal_at timestamptz,
  check (terminal_at is null or status in ('published', 'rejected')),
  check ((source = 'relist') = (tenancy_id is not null)),
  check ((status = 'published') = (published_listing_id is not null)),
  check (status in ('published', 'rejected') or (owner_name is not null and owner_phone is not null)),
  check (case transaction_type when '매매' then price_manwon is not null
         when '전세' then deposit_manwon is not null
         when '월세' then deposit_manwon is not null and monthly_rent_manwon is not null
         else true end)
);
create index pf_requests_phone_time on public.pf_listing_requests(owner_phone, created_at);
create index pf_requests_new_time on public.pf_listing_requests(created_at) where status = 'new';
create index pf_requests_retention on public.pf_listing_requests(terminal_at, id)
  where status in ('published', 'rejected') and terminal_at is not null
    and (owner_name is not null or owner_phone is not null or description is not null);

alter table public.pf_listing_requests enable row level security;
revoke all on public.pf_listing_requests from public, anon, authenticated, service_role;
-- Anonymous intake stays disabled pending H1.
grant select on public.pf_listing_requests to authenticated;
create policy pf_requests_submit on public.pf_listing_requests for insert to anon
  with check (source = 'platform-request' and status = 'new' and tenancy_id is null);
create policy pf_requests_admin_read on public.pf_listing_requests for select to authenticated
  using (auth.uid() is not null and auth.jwt()->'app_metadata'->>'role' = 'admin');

create function public.pf_bound_request_insert() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  cutoff timestamptz;
begin
  -- Keep retention independent of created_at, updated_at and later redaction.
  -- Same-status writes preserve the original stamp, including an unknown NULL.
  if tg_op = 'UPDATE' then
    if new.status not in ('published', 'rejected') then
      new.terminal_at := null;
    elsif new.status is distinct from old.status then
      new.terminal_at := clock_timestamp();
    else
      new.terminal_at := old.terminal_at;
    end if;
    return new;
  end if;

  -- A single lock couples the global and per-phone caps. The subsequent queries
  -- need fresh READ COMMITTED snapshots (including after waiting on the lock).
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'request submission unavailable' using errcode = '55000';
  end if;
  perform pg_advisory_xact_lock(33034, 1);
  cutoff := clock_timestamp();
  new.created_at := cutoff;
  new.updated_at := cutoff;
  new.terminal_at := case when new.status in ('published', 'rejected') then cutoff else null end;
  if (select count(*) from public.pf_listing_requests r
      where r.owner_phone = new.owner_phone and r.created_at >= cutoff - interval '24 hours') >= 3
     or (select count(*) from public.pf_listing_requests r
         where r.status = 'new' and r.created_at >= cutoff - interval '1 hour') >= 30 then
    raise exception 'request submission limit reached' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.pf_bound_request_insert() from public, anon, authenticated, service_role;
create trigger pf_listing_requests_bound_insert before insert or update on public.pf_listing_requests
  for each row execute function public.pf_bound_request_insert();

-- 034_pf_listing_review
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_listing_verifications (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.property_listings(id),
  tier text not null check (tier in ('site_visit', 'owner_listed', 'tenant_listed', 'withdrawn')),
  intake_channel text check (intake_channel in ('방문', '전화')),
  landlord_consent_confirmed boolean not null default false,
  listing_scope text not null default 'unknown' check (listing_scope in ('exclusive', 'shared', 'unknown')),
  transaction_type text check (transaction_type in ('매매', '전세', '월세', '단기임대')),
  legal_display jsonb,
  verification_evidence jsonb,
  tenant_method text check (tenant_method in ('sublet','assignment','new_lease')),
  note text check (char_length(note) <= 300),
  verified_by uuid not null,
  verified_at timestamptz not null default clock_timestamp(),
  check ((tier = 'withdrawn') = (intake_channel is null)),
  check ((tier = 'withdrawn' and legal_display is null and verification_evidence is null and tenant_method is null)
      or (tier <> 'withdrawn' and legal_display is not null and verification_evidence is not null)),
  check ((tier = 'tenant_listed') = (tenant_method is not null))
);
create index pf_verifications_latest on public.pf_listing_verifications(listing_id, verified_at desc, id desc);

create table public.pf_request_audit (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references public.pf_listing_requests(id),
  listing_id uuid references public.property_listings(id),
  verification_id uuid references public.pf_listing_verifications(id),
  actor_id uuid not null,
  action text not null check (action in ('request_status', 'verify_listing', 'unlist_listing')),
  previous_status text,
  new_status text,
  created_at timestamptz not null default clock_timestamp(),
  check ((action = 'request_status' and request_id is not null and listing_id is null and verification_id is null)
      or (action <> 'request_status' and request_id is null and listing_id is not null and verification_id is not null))
);
alter table public.pf_listing_verifications enable row level security;
alter table public.pf_request_audit enable row level security;
revoke all on public.pf_listing_verifications, public.pf_request_audit from public, anon, authenticated, service_role;
grant select (listing_id, tier, listing_scope, verified_at) on public.pf_listing_verifications to anon, authenticated;
grant select on public.pf_request_audit to authenticated;
create policy pf_audit_admin_read on public.pf_request_audit for select to authenticated
  using (auth.uid() is not null and auth.jwt()->'app_metadata'->>'role' = 'admin');

-- Evaluate latest including withdrawal before exposing any row; legacy table ACLs
-- and policies are left alone. The helper returns only a public visibility bit.
create function public.pf_verification_is_visible(verification_id uuid, target_listing uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public, auth as $$
  select coalesce((select v.id = verification_id and v.tier <> 'withdrawn'
    from public.pf_listing_verifications v
    join public.property_listings p on p.id = v.listing_id
    where v.listing_id = target_listing and p.closed_at is null
    order by v.verified_at desc, v.id desc limit 1), false);
$$;
revoke all on function public.pf_verification_is_visible(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.pf_verification_is_visible(uuid, uuid) to anon, authenticated;
create policy pf_verifications_public_read on public.pf_listing_verifications for select to anon, authenticated
  using (public.pf_verification_is_visible(id, listing_id));

-- A deliberately narrow projection for both list and detail; it shares the same
-- visibility check and never reads from unpublished legacy listing rows alone.
create view public.pf_public_listing_verifications_h1 with (security_barrier = true) as
  select v.listing_id, v.tier, v.listing_scope, v.verified_at, v.transaction_type, v.legal_display, v.tenant_method
  from public.pf_listing_verifications v
  where public.pf_verification_is_visible(v.id, v.listing_id);
revoke all on public.pf_public_listing_verifications_h1 from public, anon, authenticated, service_role;
grant select on public.pf_public_listing_verifications_h1 to anon, authenticated;

create function public.pf_require_admin() returns uuid
language plpgsql stable set search_path = pg_catalog, public, auth as $$
begin
  if auth.uid() is null or auth.jwt()->'app_metadata'->>'role' is distinct from 'admin' then
    raise exception 'admin required' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;
revoke all on function public.pf_require_admin() from public, anon, authenticated, service_role;

create function public.admin_list_listing_requests(status_filter text default null)
returns setof public.pf_listing_requests language plpgsql stable security definer
set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  if status_filter is not null and status_filter not in ('new', 'reviewing', 'published', 'rejected') then
    raise exception 'invalid request status' using errcode = '22023';
  end if;
  return query select r.* from public.pf_listing_requests r
    where status_filter is null or r.status = status_filter order by r.created_at desc, r.id;
end;
$$;

create function public.admin_set_listing_request_status(request_id uuid, new_status text, reason text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  old_status text;
begin
  if new_status is null or new_status not in ('reviewing', 'rejected')
    or char_length(reason) > 300 or (new_status <> 'rejected' and reason is not null) then
    raise exception 'invalid request status' using errcode = '22023';
  end if;
  select r.status into old_status from public.pf_listing_requests r where r.id = request_id for update;
  if not found or old_status not in ('new', 'reviewing') then
    raise exception 'request unavailable' using errcode = '22023';
  end if;
  if old_status = new_status then return; end if;
  update public.pf_listing_requests r set status = new_status, reject_reason = reason,
    updated_at = clock_timestamp() where r.id = request_id;
  insert into public.pf_request_audit(request_id, actor_id, action, previous_status, new_status)
    values (request_id, actor, 'request_status', old_status, new_status);
end;
$$;

create function public.admin_publish_listing_request(request_id uuid, overrides jsonb, verification jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  raise exception 'H6 approval required for shared publication' using errcode = '42501';
end;
$$;

create function public.admin_list_listing_verifications(listing_id uuid)
returns setof public.pf_listing_verifications language plpgsql stable security definer
set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query select v.* from public.pf_listing_verifications v where v.listing_id = $1
    order by v.verified_at desc, v.id desc;
end;
$$;

-- Disclosure snapshot is public. Reject extra keys, non-values and mismatched prices.
create function public.pf_h1_display_valid(d jsonb, tx text) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare k text; n numeric; floor_value numeric; total_value numeric;
begin
  if jsonb_typeof(d) is distinct from 'object' or tx is null or tx not in ('매매','전세','월세') then return false; end if;
  if (d - array['location','area','use','total_floors','floor','move_in','rooms','baths','approved_on','parking','fee','fee_basis','direction','direction_basis']
         - case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end) <> '{}'::jsonb then return false; end if;
  foreach k in array array['location','use','fee_basis','direction','direction_basis'] loop
    if jsonb_typeof(d->k) is distinct from 'string' or d->>k <> btrim(d->>k)
       or char_length(d->>k) not between 1 and 160 or d->>k in ('미확인','확인 중','해당 없음','미정','-','–','—') then return false; end if;
  end loop;
  foreach k in array array['area','total_floors','floor','rooms','baths','parking','fee'] ||
    case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end loop
    if jsonb_typeof(d->k) is distinct from 'number' then return false; end if;
    n := (d->>k)::numeric;
    if n > 100000000000 or (k <> 'floor' and n < 0) or
      (k in ('area','price','rent') and n < 0.01) or (k = 'deposit' and tx = '전세' and n < 0.01) or
      (k in ('floor','total_floors','rooms','baths','parking') and (n <> trunc(n) or n > 100000)) then return false; end if;
  end loop;
  floor_value := (d->>'floor')::numeric; total_value := (d->>'total_floors')::numeric;
  if total_value not between 1 and 500 or floor_value < -100 or floor_value = 0 or floor_value > total_value then return false; end if;
  foreach k in array array['approved_on','move_in'] loop
    if jsonb_typeof(d->k) is distinct from 'string' then return false; end if;
    if k = 'move_in' and d->>k = '즉시' then continue; end if;
    if d->>k !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' or to_char((d->>k)::date,'YYYY-MM-DD') <> d->>k then return false; end if;
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end;
$$;
revoke all on function public.pf_h1_display_valid(jsonb,text) from public, anon, authenticated, service_role;

create function public.pf_append_listing_verification(listing_id uuid, tier text, intake_channel text,
  landlord_consent_confirmed boolean, listing_scope text, note text, transaction_type text,
  legal_display jsonb, verification_evidence jsonb, tenant_method text)
returns uuid language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  previous public.pf_listing_verifications%rowtype;
  result uuid;
  stamp timestamptz;
begin
  perform 1 from public.property_listings p where p.id = $1 and (p.closed_at is null or $2 = 'withdrawn') for update;
  if not found then raise exception 'listing unavailable' using errcode = '22023'; end if;
  select v.* into previous from public.pf_listing_verifications v where v.listing_id = $1
    order by v.verified_at desc, v.id desc limit 1;
  if $2 = 'withdrawn' and not found then
    raise exception 'listing unavailable' using errcode = '22023';
  end if;
  if $2 = 'withdrawn' and previous.tier = 'withdrawn' then return previous.id; end if;
  stamp := greatest(clock_timestamp(), previous.verified_at + interval '1 microsecond');
  insert into public.pf_listing_verifications(listing_id, tier, intake_channel, landlord_consent_confirmed,
    listing_scope, note, transaction_type, verified_by, verified_at, legal_display, verification_evidence, tenant_method)
    values ($1, $2, $3, $4, coalesce($5, 'unknown'), $6, coalesce($7, previous.transaction_type), actor, stamp, $8, $9, $10)
    returning id into result;
  insert into public.pf_request_audit(listing_id, verification_id, actor_id, action, previous_status, new_status)
    values ($1, result, actor, case when $2 = 'withdrawn' then 'unlist_listing' else 'verify_listing' end, previous.tier, $2);
  return result;
end;
$$;

create function public.admin_record_listing_verification(listing_id uuid, tier text, intake_channel text,
  listing_scope text, note text, transaction_type text, legal_display jsonb, verification_evidence jsonb, tenant_method text default null)
returns uuid language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  e jsonb := $8;
  k text;
  d date;
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  consent boolean := false;
begin
  if $2 is null or $2 not in ('site_visit','owner_listed','tenant_listed') or not public.pf_h1_display_valid($7,$6)
      or $3 is null or $3 not in ('방문','전화') or jsonb_typeof(e) is distinct from 'object' then
    raise exception 'mandatory advertising fields or evidence missing' using errcode = '22023';
  end if;
  if e->'office_verified' is distinct from 'true'::jsonb then raise exception 'registered office details not confirmed' using errcode = '22023'; end if;
  foreach k in array array['authority','requested_on','advertising_terms'] ||
    case $2 when 'site_visit' then array['visited_on','visitor','visit_scope','visit_evidence'] else array[]::text[] end loop
    if jsonb_typeof(e->k) is distinct from 'string' or char_length(e->>k) > 300 or char_length(btrim(e->>k)) = 0 then
      raise exception 'verification evidence missing' using errcode = '22023';
    end if;
    if k in ('requested_on','visited_on') then
      if e->>k !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid evidence date' using errcode = '22023'; end if;
      d := (e->>k)::date;
      if d > today then raise exception 'future evidence date' using errcode = '22023'; end if;
    end if;
  end loop;
  if $2 = 'tenant_listed' then
    if $6 not in ('전세','월세') or $9 is null or $9 not in ('sublet','assignment','new_lease') then
      raise exception 'tenant transaction method required' using errcode = '22023';
    end if;
    if $9 in ('sublet','assignment') then
      consent := e->'landlord_consent' is not distinct from 'true'::jsonb;
      if not consent then raise exception 'landlord consent not confirmed' using errcode = '22023'; end if;
    elsif e->'landlord_instruction' is distinct from 'true'::jsonb or e->'price_confirmed' is distinct from 'true'::jsonb
       or e->'move_in_confirmed' is distinct from 'true'::jsonb then
      raise exception 'landlord instruction, price and move-in must be confirmed' using errcode = '22023';
    end if;
  elsif $9 is not null then raise exception 'unexpected tenant method' using errcode = '22023';
  end if;
  return public.pf_append_listing_verification($1,$2,$3,consent,$4,$5,$6,$7,e,$9);
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'invalid evidence date' using errcode = '22023';
end;
$$;

create function public.admin_unlist_from_platform(listing_id uuid, reason text)
returns uuid language sql security definer set search_path = pg_catalog, public, auth as $$
  select public.pf_append_listing_verification($1, 'withdrawn', null, false, 'unknown', $2, null, null, null, null);
$$;

revoke all on function public.admin_list_listing_requests(text), public.admin_set_listing_request_status(uuid,text,text),
  public.admin_publish_listing_request(uuid,jsonb,jsonb), public.admin_list_listing_verifications(uuid),
  public.pf_append_listing_verification(uuid,text,text,boolean,text,text,text,jsonb,jsonb,text),
  public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text), public.admin_unlist_from_platform(uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_listing_requests(text), public.admin_set_listing_request_status(uuid,text,text),
  public.admin_publish_listing_request(uuid,jsonb,jsonb), public.admin_list_listing_verifications(uuid),
  public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text), public.admin_unlist_from_platform(uuid,text)
  to authenticated;

-- 035_pf_members_tenancies
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- pgcrypto is a prerequisite; don't install or relocate a shared extension here.
do $$ begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pgcrypto') then
    raise exception 'pgcrypto prerequisite missing';
  end if;
end $$;

create table public.pf_members (
  user_id uuid primary key references auth.users(id),
  display_name text not null check (char_length(display_name) between 1 and 30 and btrim(display_name) <> ''),
  terms_accepted_at timestamptz not null default now(),
  privacy_accepted_at timestamptz not null default now(),
  deletion_requested_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.pf_favorites (
  user_id uuid references public.pf_members(user_id) on delete cascade,
  listing_id uuid references public.property_listings(id),
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);
create table public.pf_tenancies (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references public.property_listings(id),
  transaction_type text not null check (transaction_type in ('매매', '전세', '월세', '단기임대')),
  address_label text not null check (char_length(address_label) between 5 and 200 and char_length(btrim(address_label)) >= 5),
  contract_date date not null check (isfinite(contract_date)),
  start_date date not null check (isfinite(start_date)),
  end_date date check (isfinite(end_date)),
  deposit_manwon bigint check (deposit_manwon >= 0),
  monthly_rent_manwon bigint check (monthly_rent_manwon >= 0),
  price_manwon bigint check (price_manwon >= 0),
  landlord_user_id uuid references public.pf_members(user_id) on delete set null,
  tenant_user_id uuid references public.pf_members(user_id) on delete set null,
  status text not null default 'active' check (status in ('active', 'ended')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (case when transaction_type = '매매' then end_date is null else end_date is not null and end_date > start_date end),
  check (landlord_user_id is null or tenant_user_id is null or landlord_user_id <> tenant_user_id)
);
create index pf_tenancies_landlord on public.pf_tenancies(landlord_user_id);
create index pf_tenancies_tenant on public.pf_tenancies(tenant_user_id);
create table public.pf_invites (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.pf_tenancies(id),
  role text not null check (role in ('landlord', 'tenant')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  claimed_by uuid,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((claimed_by is null) = (claimed_at is null))
);
create index pf_invites_unclaimed on public.pf_invites(tenancy_id, role) where claimed_at is null;
alter table public.pf_listing_requests add constraint pf_requests_tenancy_fk
  foreign key (tenancy_id) references public.pf_tenancies(id);

alter table public.pf_members enable row level security;
alter table public.pf_favorites enable row level security;
alter table public.pf_tenancies enable row level security;
alter table public.pf_invites enable row level security;
revoke all on public.pf_members, public.pf_favorites, public.pf_tenancies, public.pf_invites
  from public, anon, authenticated, service_role;
grant select on public.pf_members, public.pf_favorites, public.pf_tenancies to authenticated;
grant insert (user_id, display_name) on public.pf_members to authenticated;
grant update (display_name) on public.pf_members to authenticated;
grant insert (user_id, listing_id), delete on public.pf_favorites to authenticated;
create policy pf_members_read on public.pf_members for select to authenticated using
  (auth.uid() = user_id or (auth.uid() is not null and auth.jwt()->'app_metadata'->>'role' = 'admin'));
create policy pf_members_insert on public.pf_members for insert to authenticated with check (auth.uid() = user_id);
create policy pf_members_name on public.pf_members for update to authenticated
  using (auth.uid() = user_id and deletion_requested_at is null) with check (auth.uid() = user_id and deletion_requested_at is null);
create policy pf_favorites_read on public.pf_favorites for select to authenticated using (auth.uid() = user_id);
create policy pf_favorites_add on public.pf_favorites for insert to authenticated with check
  (auth.uid() = user_id and exists (select 1 from public.pf_members m where m.user_id = auth.uid() and m.deletion_requested_at is null)
    and exists (select 1 from public.pf_public_listing_verifications_h1 v where v.listing_id = pf_favorites.listing_id));
create policy pf_favorites_remove on public.pf_favorites for delete to authenticated using (auth.uid() = user_id);
create policy pf_tenancies_read on public.pf_tenancies for select to authenticated using
  (auth.uid() in (landlord_user_id, tenant_user_id) or (auth.uid() is not null and auth.jwt()->'app_metadata'->>'role' = 'admin'));

-- Internal only. Resolve pgcrypto from the extension catalog, not caller search_path.
create function public.pf_issue_invite(tenancy_id uuid, role text) returns text
language plpgsql set search_path = pg_catalog, public, auth as $$
declare
  crypto_schema text;
  token text;
  issued_at timestamptz := clock_timestamp();
begin
  select n.nspname into strict crypto_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(24), ''hex'')', crypto_schema) into token;
  insert into public.pf_invites(tenancy_id, role, token_hash, expires_at, created_at)
    values ($1, $2, encode(sha256(convert_to(token, 'UTF8')), 'hex'), issued_at + interval '14 days', issued_at);
  return token;
end;
$$;

create function public.admin_create_tenancy(payload jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  new_id uuid;
  landlord_token text;
  tenant_token text;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 4096 then
    raise exception 'invalid tenancy payload' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(payload) e where
      case when e.key in ('listing_id', 'transaction_type', 'address_label', 'contract_date', 'start_date', 'end_date')
           then jsonb_typeof(e.value) not in ('string', 'null')
           when e.key in ('deposit_manwon', 'monthly_rent_manwon', 'price_manwon')
           then jsonb_typeof(e.value) not in ('number', 'null') else true end) then
    raise exception 'invalid tenancy payload' using errcode = '22023';
  end if;
  insert into public.pf_tenancies(listing_id, transaction_type, address_label, contract_date, start_date, end_date,
    deposit_manwon, monthly_rent_manwon, price_manwon, created_by)
    values ((payload->>'listing_id')::uuid, payload->>'transaction_type', payload->>'address_label',
      (payload->>'contract_date')::date, (payload->>'start_date')::date, (payload->>'end_date')::date,
      (payload->>'deposit_manwon')::bigint, (payload->>'monthly_rent_manwon')::bigint, (payload->>'price_manwon')::bigint, actor)
    returning id into new_id;
  landlord_token := public.pf_issue_invite(new_id, 'landlord');
  tenant_token := public.pf_issue_invite(new_id, 'tenant');
  return jsonb_build_object('tenancy_id', new_id, 'landlord_token', landlord_token, 'tenant_token', tenant_token);
end;
$$;

create function public.admin_reissue_invite(tenancy_id uuid, role text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  perform 1 from public.pf_tenancies t where t.id = $1 and t.status = 'active' and
    (($2 = 'landlord' and t.landlord_user_id is null) or ($2 = 'tenant' and t.tenant_user_id is null)) for update;
  if not found then raise exception 'invite unavailable' using errcode = '22023'; end if;
  update public.pf_invites i set expires_at = least(i.expires_at, clock_timestamp())
    where i.tenancy_id = $1 and i.role = $2 and i.claimed_at is null;
  return public.pf_issue_invite($1, $2);
end;
$$;

create function public.admin_end_tenancy(tenancy_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  perform 1 from public.pf_tenancies t where t.id = $1 and t.status = 'active' for update;
  if not found then return; end if;
  update public.pf_tenancies t set status = 'ended', updated_at = clock_timestamp() where t.id = $1;
  update public.pf_invites i set expires_at = least(i.expires_at, clock_timestamp())
    where i.tenancy_id = $1 and i.claimed_at is null;
end;
$$;

create function public.claim_invite(token text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := auth.uid();
  invite public.pf_invites%rowtype;
  target public.pf_tenancies%rowtype;
  hash text;
begin
  if actor is not null and octet_length(token) = 48 and token ~ '^[0-9a-f]{48}$' then
    hash := encode(sha256(convert_to(token, 'UTF8')), 'hex');
    perform 1 from public.pf_members m where m.user_id = actor and m.deletion_requested_at is null for update;
    if found then
      select i.* into invite from public.pf_invites i where i.token_hash = hash;
      if found then
        -- Rotation, ending, and claiming all lock tenancy before invite.
        select t.* into target from public.pf_tenancies t where t.id = invite.tenancy_id for update;
        select i.* into invite from public.pf_invites i where i.token_hash = hash for update;
        if found and target.status = 'active' and invite.claimed_at is null and invite.expires_at > clock_timestamp()
          and ((invite.role = 'landlord' and target.landlord_user_id is null and target.tenant_user_id is distinct from actor)
            or (invite.role = 'tenant' and target.tenant_user_id is null and target.landlord_user_id is distinct from actor)) then
          update public.pf_tenancies t set
            landlord_user_id = case when invite.role = 'landlord' then actor else t.landlord_user_id end,
            tenant_user_id = case when invite.role = 'tenant' then actor else t.tenant_user_id end,
            updated_at = clock_timestamp() where t.id = target.id;
          update public.pf_invites i set claimed_by = actor, claimed_at = clock_timestamp() where i.id = invite.id;
          return target.id;
        end if;
      end if;
    end if;
  end if;
  raise exception 'invalid_or_expired' using errcode = '22023';
end;
$$;

create function public.request_account_deletion() returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  if auth.uid() is null then raise exception 'membership required' using errcode = '42501'; end if;
  update public.pf_members m set deletion_requested_at = clock_timestamp()
    where m.user_id = auth.uid() and m.deletion_requested_at is null;
end;
$$;

revoke all on function public.pf_issue_invite(uuid,text), public.admin_create_tenancy(jsonb),
  public.admin_reissue_invite(uuid,text), public.admin_end_tenancy(uuid), public.claim_invite(text),
  public.request_account_deletion() from public, anon, authenticated, service_role;
grant execute on function public.admin_create_tenancy(jsonb), public.admin_reissue_invite(uuid,text),
  public.admin_end_tenancy(uuid), public.claim_invite(text), public.request_account_deletion() to authenticated;

-- 036_pf_repairs_relist_metrics
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_repair_requests (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.pf_tenancies(id),
  created_by uuid not null default auth.uid(),
  category text not null check (category in ('누수', '난방·온수', '전기', '설비', '기타')),
  body text not null check (char_length(body) between 1 and 1000 and btrim(body) <> ''),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index pf_repairs_tenancy on public.pf_repair_requests(tenancy_id, created_at);
create table public.pf_repair_events (
  id uuid primary key default gen_random_uuid(),
  repair_id uuid not null references public.pf_repair_requests(id),
  actor_id uuid not null,
  previous_status text not null check (previous_status in ('open', 'acknowledged')),
  new_status text not null check (new_status in ('acknowledged', 'resolved')),
  created_at timestamptz not null default clock_timestamp(),
  check (previous_status <> new_status)
);
create index pf_repair_events_history on public.pf_repair_events(repair_id, created_at);
create table public.pf_channel_monthly (
  month date not null check (isfinite(month) and extract(day from month) = 1),
  channel text not null check (channel in ('zigbang', 'platform', 'other')),
  ad_spend_krw bigint not null check (ad_spend_krw >= 0),
  contracts int not null check (contracts >= 0),
  note text check (char_length(note) <= 1000),
  updated_by uuid not null,
  updated_at timestamptz not null,
  primary key (month, channel)
);
alter table public.pf_repair_requests enable row level security;
alter table public.pf_repair_events enable row level security;
alter table public.pf_channel_monthly enable row level security;
revoke all on public.pf_repair_requests, public.pf_repair_events, public.pf_channel_monthly
  from public, anon, authenticated, service_role;
grant select on public.pf_repair_requests, public.pf_repair_events, public.pf_channel_monthly to authenticated;
grant insert (tenancy_id, category, body) on public.pf_repair_requests to authenticated;
create policy pf_repairs_read on public.pf_repair_requests for select to authenticated using
  (exists (select 1 from public.pf_tenancies t where t.id = pf_repair_requests.tenancy_id));
create policy pf_repairs_submit on public.pf_repair_requests for insert to authenticated with check
  (created_by = auth.uid() and status = 'open'
    and exists (select 1 from public.pf_tenancies t
      where t.id = pf_repair_requests.tenancy_id and t.status = 'active' and t.tenant_user_id = auth.uid())
    and exists (select 1 from public.pf_members m where m.user_id = auth.uid() and m.deletion_requested_at is null));
create policy pf_repair_events_read on public.pf_repair_events for select to authenticated using
  (exists (select 1 from public.pf_repair_requests r where r.id = pf_repair_events.repair_id));
create policy pf_monthly_admin_read on public.pf_channel_monthly for select to authenticated using
  (auth.uid() is not null and auth.jwt()->'app_metadata'->>'role' = 'admin');

create function public.set_repair_status(id uuid, status text) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := auth.uid();
  admin boolean := coalesce(auth.jwt()->'app_metadata'->>'role' = 'admin', false);
  contract public.pf_tenancies%rowtype;
  repair public.pf_repair_requests%rowtype;
begin
  if actor is null then raise exception 'repair unavailable' using errcode = '42501'; end if;
  select t.* into contract from public.pf_tenancies t join public.pf_repair_requests r on r.tenancy_id = t.id
    where r.id = $1 for update of t;
  if not found or not (admin or contract.landlord_user_id is not distinct from actor
      or (contract.tenant_user_id is not distinct from actor and $2 is not distinct from 'resolved')) then
    raise exception 'repair unavailable' using errcode = '42501';
  end if;
  select r.* into strict repair from public.pf_repair_requests r where r.id = $1 for update;
  if repair.status = $2 then return; end if;
  if $2 is null or $2 not in ('acknowledged', 'resolved') or repair.status = 'resolved' then
    raise exception 'invalid repair transition' using errcode = '22023';
  end if;
  update public.pf_repair_requests r set status = $2, updated_at = clock_timestamp() where r.id = $1;
  insert into public.pf_repair_events(repair_id, actor_id, previous_status, new_status)
    values ($1, actor, repair.status, $2);
end;
$$;

create unique index pf_one_open_relist on public.pf_listing_requests(tenancy_id)
  where source = 'relist' and status in ('new', 'reviewing');
create function public.request_relist(tenancy_id uuid, changes jsonb) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := auth.uid();
  member_name text;
  contract public.pf_tenancies%rowtype;
  new_id uuid;
begin
  if actor is null then raise exception 'relist unavailable' using errcode = '42501'; end if;
  select m.display_name into member_name from public.pf_members m
    where m.user_id = actor and m.deletion_requested_at is null for update;
  if not found then raise exception 'relist unavailable' using errcode = '42501'; end if;
  select t.* into contract from public.pf_tenancies t where t.id = $1 and t.landlord_user_id = actor for update;
  if not found then raise exception 'relist unavailable' using errcode = '42501'; end if;
  if jsonb_typeof(changes) is distinct from 'object' or octet_length(changes::text) > 8192 then
    raise exception 'invalid relist payload' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(changes) e where
      case when e.key in ('transaction_type','property_type','address_text','district','description','owner_phone','available_from')
           then jsonb_typeof(e.value) not in ('string', 'null')
           when e.key in ('area_m2','price_manwon','deposit_manwon','monthly_rent_manwon')
           then jsonb_typeof(e.value) not in ('number', 'null')
           when e.key in ('privacy_consent','brokerage_consent') then jsonb_typeof(e.value) <> 'boolean'
           else true end) then
    raise exception 'invalid relist payload' using errcode = '22023';
  end if;
  if exists (select 1 from public.pf_listing_requests r where r.tenancy_id = $1
    and r.source = 'relist' and r.status in ('new', 'reviewing')) then
    raise exception 'open relist already exists' using errcode = '23505';
  end if;
  insert into public.pf_listing_requests(transaction_type, property_type, address_text, district, price_manwon,
    deposit_manwon, monthly_rent_manwon, available_from, area_m2, description, owner_name, owner_phone,
    owner_role, privacy_consent, brokerage_consent, source, tenancy_id)
    values (coalesce(changes->>'transaction_type', contract.transaction_type), changes->>'property_type',
      coalesce(changes->>'address_text', contract.address_label), changes->>'district',
      (changes->>'price_manwon')::bigint, (changes->>'deposit_manwon')::bigint, (changes->>'monthly_rent_manwon')::bigint,
      (changes->>'available_from')::date, (changes->>'area_m2')::numeric, changes->>'description', member_name,
      changes->>'owner_phone', '소유자', (changes->>'privacy_consent')::boolean,
      (changes->>'brokerage_consent')::boolean, 'relist', $1) returning id into new_id;
  return new_id;
end;
$$;

create function public.admin_set_channel_monthly(month date, channel text, ad_spend_krw bigint, contracts int, note text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  insert into public.pf_channel_monthly as m(month, channel, ad_spend_krw, contracts, note, updated_by, updated_at)
    values ($1, $2, $3, $4, $5, actor, clock_timestamp())
    on conflict on constraint pf_channel_monthly_pkey do update
    set ad_spend_krw = excluded.ad_spend_krw, contracts = excluded.contracts, note = excluded.note,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where (m.ad_spend_krw, m.contracts, m.note) is distinct from
          (excluded.ad_spend_krw, excluded.contracts, excluded.note);
end;
$$;
revoke all on function public.set_repair_status(uuid,text), public.request_relist(uuid,jsonb),
  public.admin_set_channel_monthly(date,text,bigint,int,text) from public, anon, authenticated, service_role;
grant execute on function public.set_repair_status(uuid,text), public.request_relist(uuid,jsonb),
  public.admin_set_channel_monthly(date,text,bigint,int,text) to authenticated;

-- 038_pf_intake_items
-- Optional M3i expansion; do not apply to a live project before the intake gates.
-- Roll back the app by leaving intake disabled; preserve queue rows and dedupe keys.
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_intake_items (
  id uuid primary key default gen_random_uuid(),
  source_message_key text not null unique check (source_message_key collate "C" ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('listing_offer', 'seeker', 'other')),
  parsed jsonb,
  contact_name text check (char_length(contact_name) between 1 and 30 and btrim(contact_name) <> ''),
  contact_phone text check (contact_phone collate "C" ~ '^([0-9]{9,11}|[0-9]{2,3}-[0-9]{3,4}-[0-9]{4})$'),
  intake_channel text check (intake_channel in ('카톡', '문자', '전화메모')),
  raw_text text check (char_length(raw_text) between 1 and 8192 and raw_text ~ '[^[:space:]]'),
  status text not null default 'new' check (status in ('new', 'reviewed', 'converted', 'discarded')),
  converted_request_id uuid references public.pf_listing_requests(id),
  created_at timestamptz not null default now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  redacted_at timestamptz,
  check ((status = 'converted') = (converted_request_id is not null)),
  check ((status = 'new' and reviewed_at is null and reviewed_by is null)
      or (status <> 'new' and reviewed_at is not null and reviewed_by is not null)),
  check (kind <> 'other' or (parsed is null and contact_name is null and contact_phone is null and intake_channel is null)),
  check ((raw_text is not null and redacted_at is null and (kind = 'other' or parsed is not null))
      or (raw_text is null and redacted_at is not null and parsed is null and contact_name is null and contact_phone is null)),
  check (parsed is null or (
    kind in ('listing_offer', 'seeker') and intake_channel is not null
    and jsonb_typeof(parsed) = 'object'
    and (parsed - array['transaction_type', 'district', 'price_manwon', 'deposit_manwon', 'monthly_rent_manwon', 'available_from']) = '{}'::jsonb
    and (parsed->>'transaction_type' in ('매매', '전세', '월세', '단기임대')) is true
    and (jsonb_typeof(parsed->'district') = 'string' and char_length(parsed->>'district') between 1 and 30
         and btrim(parsed->>'district') <> '') is true
    and (not parsed ? 'price_manwon' or (jsonb_typeof(parsed->'price_manwon') = 'number'
         and (parsed->>'price_manwon') collate "C" ~ '^[0-9]{1,16}$'
         and (length(parsed->>'price_manwon') < 16 or (parsed->>'price_manwon') collate "C" <= '9007199254740991')))
    and (not parsed ? 'deposit_manwon' or (jsonb_typeof(parsed->'deposit_manwon') = 'number'
         and (parsed->>'deposit_manwon') collate "C" ~ '^[0-9]{1,16}$'
         and (length(parsed->>'deposit_manwon') < 16 or (parsed->>'deposit_manwon') collate "C" <= '9007199254740991')))
    and (not parsed ? 'monthly_rent_manwon' or (jsonb_typeof(parsed->'monthly_rent_manwon') = 'number'
         and (parsed->>'monthly_rent_manwon') collate "C" ~ '^[0-9]{1,16}$'
         and (length(parsed->>'monthly_rent_manwon') < 16 or (parsed->>'monthly_rent_manwon') collate "C" <= '9007199254740991')))
    and (not parsed ? 'available_from' or (jsonb_typeof(parsed->'available_from') = 'string'
         and (parsed->>'available_from') collate "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(parsed->>'available_from', 'date')))
  ))
);
create index pf_intake_items_queue on public.pf_intake_items(created_at desc, id);
create index pf_intake_items_new on public.pf_intake_items(created_at) where status = 'new';

alter table public.pf_intake_items enable row level security;
revoke all on public.pf_intake_items from public, anon, authenticated, service_role;
-- Table-local ACL only; never provision a broad Supabase service key to a worker.
-- A future scoped inserter must use ON CONFLICT DO NOTHING without RETURNING.
grant insert (source_message_key, kind, parsed, contact_name, contact_phone, intake_channel, raw_text)
  on public.pf_intake_items to service_role;
create policy pf_intake_insert_only on public.pf_intake_items for insert to service_role
  with check (status = 'new' and raw_text is not null
     and (kind = 'other' or parsed is not null));
-- The table constraint and column ACL also enforce initial payloads under BYPASSRLS.

create function public.admin_list_intake_items(page_offset integer default 0)
returns table (id uuid, kind text, parsed jsonb, contact_name text, contact_phone text,
  intake_channel text, raw_text text, status text, created_at timestamptz, reviewed_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  perform public.pf_require_admin();
  if page_offset is null or page_offset < 0 then
    raise exception 'invalid intake page' using errcode = '22023';
  end if;
  return query select i.id, i.kind, i.parsed, i.contact_name, i.contact_phone,
    i.intake_channel, i.raw_text, i.status, i.created_at, i.reviewed_at
    from public.pf_intake_items i order by i.created_at desc, i.id
    limit 13 offset page_offset;
end;
$$;

create function public.admin_count_new_intake_items() returns bigint
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  perform public.pf_require_admin();
  return (select count(*) from public.pf_intake_items i where i.status = 'new');
end;
$$;

create function public.admin_set_intake_status(item_id uuid, new_status text) returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare reviewer uuid := public.pf_require_admin();
begin
  -- H1: no conversion, inferred consent, contact or publication.
  if item_id is null or new_status is null or new_status not in ('reviewed', 'discarded') then
    raise exception 'invalid intake transition' using errcode = '22023';
  end if;
  update public.pf_intake_items i set status = new_status, reviewed_by = reviewer, reviewed_at = now()
    where i.id = item_id and i.status = 'new';
  if not found then
    raise exception 'intake item is not pending' using errcode = '55000';
  end if;
end;
$$;

revoke all on function public.admin_list_intake_items(integer), public.admin_count_new_intake_items(),
  public.admin_set_intake_status(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_list_intake_items(integer), public.admin_count_new_intake_items(),
  public.admin_set_intake_status(uuid, text) to authenticated;

-- Operator-only, unscheduled. Keep metadata for idempotence and return counts only.
create function public.pf_redact_expired_intake_items() returns bigint
language plpgsql set search_path = pg_catalog as $$
declare redacted bigint;
begin
  update public.pf_intake_items i
    set raw_text = null, contact_name = null, contact_phone = null, parsed = null, redacted_at = now()
    where i.raw_text is not null
      and ((i.reviewed_at is not null and i.reviewed_at <= now() - interval '2160 hours')
        or (i.reviewed_at is null and i.created_at <= now() - interval '4320 hours'));
  get diagnostics redacted = row_count;
  return redacted;
end;
$$;
revoke all on function public.pf_redact_expired_intake_items() from public, anon, authenticated, service_role;

-- Closed until separate H1/H7 approvals; remove only the approved gate later.

revoke insert (source_message_key,kind,parsed,contact_name,contact_phone,intake_channel,raw_text) on public.pf_intake_items from service_role;

create function public.pf_admin_m1_ready() returns boolean language plpgsql stable security definer
set search_path=pg_catalog as $$ begin
  perform public.pf_require_admin();
  return not exists(select from (values ('public.pf_listing_requests'),('public.pf_listing_verifications'),('public.pf_request_audit'),('public.pf_members'),('public.pf_favorites'),('public.pf_tenancies'),('public.pf_invites'),('public.pf_repair_requests'),('public.pf_repair_events'),('public.pf_channel_monthly'),('public.pf_intake_items'),('public.pf_public_listing_verifications_h1')) as names(name) where to_regclass(name) is null)
    and to_regprocedure('public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text)') is not null;
end $$;
revoke all on function public.pf_admin_m1_ready() from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_m1_ready() to authenticated;

-- One explicitly chosen, pending member; SQL Editor owner only. No Auth deletion.
create function public.pf_process_member_deletion(target_member uuid) returns boolean
language plpgsql set search_path=pg_catalog as $$
begin
  perform 1 from public.pf_members where user_id=target_member and deletion_requested_at is not null for update;
  if not found then return false; end if;
  if exists(select from auth.users where id=target_member and coalesce(raw_app_meta_data->>'role','') not in ('','member')) then
    raise exception 'shared role requires owner review' using errcode='42501';
  end if;
  if exists(select from public.pf_tenancies where status='active' and target_member in (landlord_user_id,tenant_user_id)) then
    raise exception 'active contract requires owner review' using errcode='55000';
  end if;
  update public.pf_invites set claimed_by=null, claimed_at=null, expires_at=least(expires_at,statement_timestamp()) where claimed_by=target_member;
  delete from public.pf_members where user_id=target_member;
  return found; -- favorites cascade; ended tenancy links null; contract and audit history stay.
end $$;
revoke all on function public.pf_process_member_deletion(uuid) from public, anon, authenticated, service_role;

-- Fail atomically if the candidate did not install with closed write entrypoints.
do $$ begin
  if exists(select from (values ('public.pf_listing_requests'),('public.pf_listing_verifications'),('public.pf_request_audit'),('public.pf_members'),('public.pf_favorites'),('public.pf_tenancies'),('public.pf_invites'),('public.pf_repair_requests'),('public.pf_repair_events'),('public.pf_channel_monthly'),('public.pf_intake_items'),('public.pf_public_listing_verifications_h1')) as names(name) where to_regclass(name) is null)
      or has_any_column_privilege('anon','public.pf_listing_requests','INSERT')
      or has_any_column_privilege('service_role','public.pf_intake_items','INSERT')
      or has_function_privilege('authenticated','public.pf_process_member_deletion(uuid)','EXECUTE') then
    raise exception 'M1 postflight mismatch';
  end if;
end $$;
commit;
