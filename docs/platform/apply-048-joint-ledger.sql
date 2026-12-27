-- 048: private admin joint-brokerage ledger and consent-gated publication handoff.
-- SQL Editor only. Apply once after M1/033; a second or partial apply is rejected.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.property_listings') is null
     or to_regclass('public.pf_listing_verifications') is null
     or to_regprocedure('public.pf_require_admin()') is null
     or not exists (select from pg_catalog.pg_extension where extname = 'pgcrypto') then
    raise exception '048 prerequisite missing: property_listings, pf_require_admin, or pgcrypto';
  end if;
  if to_regclass('public.pf_joint_ledger') is not null
     or to_regclass('public.pf_joint_listing_tasks') is not null
     or to_regprocedure('public.pf_admin_joint_list()') is not null
     or to_regprocedure('public.pf_admin_joint_save(uuid,jsonb)') is not null
     or to_regprocedure('public.pf_admin_joint_set_hidden(uuid,boolean)') is not null
     or to_regprocedure('public.pf_admin_joint_create_listing(uuid,jsonb)') is not null then
    raise exception '048 already or partially applied';
  end if;
  if not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.property_listings'::regclass
       and attname in ('id','title','description','price','deposit','monthly_rent','currency',
                       'property_type','address','city','district','latitude','longitude','images',
                       'contact_name','contact_phone','contact_email','user_id','closed_at')
       and not attisdropped
    having count(*) = 19
  ) then
    raise exception '048 property_listings shape differs from the supported publication payload';
  end if;
end $$;

create table public.pf_joint_ledger (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  transaction_type text not null check (transaction_type in ('sale','jeonse','monthly')),
  neighborhood text not null check (char_length(btrim(neighborhood)) between 1 and 120),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  sale_price numeric check (sale_price is null or sale_price >= 0),
  deposit numeric check (deposit is null or deposit >= 0),
  monthly_rent numeric check (monthly_rent is null or monthly_rent >= 0),
  source_office text not null check (char_length(btrim(source_office)) between 1 and 200),
  received_on date not null,
  status text not null default 'checking' check (status in ('checking','available','closed')),
  area numeric check (area is null or area > 0),
  floor text check (floor is null or char_length(floor) <= 50),
  move_in text check (move_in is null or char_length(move_in) <= 120),
  source_phone text check (source_phone is null or char_length(source_phone) <= 30),
  memo text check (memo is null or char_length(memo) <= 4000),
  consent text not null default 'unchecked' check (consent in ('unchecked','allowed','denied')),
  consent_on date,
  consent_method text check (consent_method in ('phone','text','written')),
  consent_recorded_by uuid,
  photo_allowed boolean not null default false,
  hidden_at timestamptz,
  listing_id uuid unique references public.property_listings(id),
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pf_joint_ledger_price_shape check (
    (transaction_type = 'sale' and sale_price is not null and deposit is null and monthly_rent is null)
    or (transaction_type = 'jeonse' and sale_price is null and deposit is not null and monthly_rent is null)
    or (transaction_type = 'monthly' and sale_price is null and deposit is not null and monthly_rent is not null)
  ),
  constraint pf_joint_ledger_consent_shape check (
    (consent = 'allowed' and consent_on is not null and consent_method is not null and consent_recorded_by is not null)
    or (consent <> 'allowed' and consent_on is null and consent_method is null and consent_recorded_by is null)
  )
);

create table public.pf_joint_listing_tasks (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  joint_id uuid not null references public.pf_joint_ledger(id) on delete cascade,
  listing_id uuid not null references public.property_listings(id),
  task_kind text not null check (task_kind = 'publication_review'),
  reason text not null check (reason in ('consent_revoked','availability_changed','photo_permission_revoked')),
  status text not null default 'open' check (status in ('open','resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint pf_joint_listing_tasks_resolution check (
    (status = 'open' and resolved_at is null) or (status = 'resolved' and resolved_at is not null)
  )
);
create unique index pf_joint_listing_tasks_one_open
  on public.pf_joint_listing_tasks(joint_id) where status = 'open';

alter table public.pf_joint_ledger enable row level security;
alter table public.pf_joint_ledger force row level security;
alter table public.pf_joint_listing_tasks enable row level security;
alter table public.pf_joint_listing_tasks force row level security;
revoke all on table public.pf_joint_ledger, public.pf_joint_listing_tasks
  from public, anon, authenticated, service_role;

create function public.pf_joint_listing_publishable(p_joint public.pf_joint_ledger, p_images text[])
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_joint.status = 'available'
     and p_joint.consent = 'allowed'
     and (coalesce(pg_catalog.cardinality(p_images), 0) = 0 or p_joint.photo_allowed)
$$;

create function public.pf_joint_guard_listing_publication() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare joint_row public.pf_joint_ledger;
begin
  if new.closed_at is not null then return new; end if;
  select j.* into joint_row from public.pf_joint_ledger j where j.listing_id = new.id for share;
  if found and new.closed_at is null
     and not public.pf_joint_listing_publishable(joint_row, new.images) then
    raise exception 'linked joint listing is not approved for publication' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger property_listings_joint_publication_guard
before update of closed_at, images on public.property_listings
for each row execute function public.pf_joint_guard_listing_publication();

create function public.pf_joint_guard_platform_publication() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.tier <> 'withdrawn' and exists (
    select from public.pf_joint_ledger j where j.listing_id = new.listing_id
  ) then
    raise exception 'linked joint listings cannot be published on this channel' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger pf_verifications_joint_publication_guard
before insert or update of listing_id, tier on public.pf_listing_verifications
for each row execute function public.pf_joint_guard_platform_publication();

create function public.pf_joint_queue_publication_review() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  listing_open boolean;
  listing_images text[];
  task_reason text;
begin
  if new.listing_id is null then return new; end if;
  select p.closed_at is null, p.images into listing_open, listing_images
    from public.property_listings p where p.id = new.listing_id;
  if not coalesce(listing_open, false) then
    return new;
  end if;
  if public.pf_joint_listing_publishable(new, listing_images) then
    update public.pf_joint_listing_tasks
       set status = 'resolved', resolved_at = now()
     where joint_id = new.id and status = 'open';
    return new;
  end if;

  task_reason := case
    when new.consent <> 'allowed' then 'consent_revoked'
    when new.status <> 'available' then 'availability_changed'
    else 'photo_permission_revoked'
  end;
  insert into public.pf_joint_listing_tasks(joint_id, listing_id, task_kind, reason)
  values (new.id, new.listing_id, 'publication_review', task_reason)
  on conflict (joint_id) where status = 'open' do update
    set listing_id = excluded.listing_id, reason = excluded.reason, created_at = now();
  return new;
end;
$$;
create trigger pf_joint_ledger_publication_review
before update of status, consent, consent_on, consent_method, photo_allowed on public.pf_joint_ledger
for each row execute function public.pf_joint_queue_publication_review();

create function public.pf_admin_joint_list()
returns table (
  id uuid, transaction_type text, neighborhood text, name text,
  sale_price numeric, deposit numeric, monthly_rent numeric,
  source_office text, received_on date, status text, area numeric, floor text,
  move_in text, source_phone text, memo text, consent text, consent_on date,
  consent_method text, photo_allowed boolean, hidden_at timestamptz,
  listing_id uuid, needs_review boolean
)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query
  select j.id, j.transaction_type, j.neighborhood, j.name,
         j.sale_price, j.deposit, j.monthly_rent, j.source_office, j.received_on,
         j.status, j.area, j.floor, j.move_in, j.source_phone, j.memo,
         j.consent, j.consent_on, j.consent_method, j.photo_allowed,
         j.hidden_at, j.listing_id,
         coalesce(p.closed_at is null and not public.pf_joint_listing_publishable(j, p.images), false)
    from public.pf_joint_ledger j
    left join public.property_listings p on p.id = j.listing_id
   order by j.received_on desc, j.created_at desc, j.id;
end;
$$;

create function public.pf_admin_joint_save(p_id uuid, p_values jsonb)
returns public.pf_joint_ledger
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  current_row public.pf_joint_ledger;
  result public.pf_joint_ledger;
  prior_consent jsonb;
  allowed_keys constant text[] := array[
    'transaction_type','neighborhood','name','sale_price','deposit','monthly_rent',
    'source_office','received_on','status','area','floor','move_in','source_phone',
    'memo','consent','consent_on','consent_method','photo_allowed'
  ];
  key text;
begin
  if p_values is null or pg_catalog.jsonb_typeof(p_values) <> 'object' then
    raise exception 'joint values must be an object' using errcode = '22023';
  end if;
  for key in select pg_catalog.jsonb_object_keys(p_values) loop
    if not key = any(allowed_keys) then
      raise exception 'unsupported joint field: %', key using errcode = '22023';
    end if;
  end loop;

  if p_id is null then
    current_row.status := 'checking';
    current_row.consent := 'unchecked';
    current_row.photo_allowed := false;
    current_row := pg_catalog.jsonb_populate_record(current_row, p_values);
    if current_row.consent = 'allowed' then current_row.consent_recorded_by := actor; end if;
    current_row.id := pg_catalog.gen_random_uuid();
    current_row.created_by := actor;
    current_row.updated_by := actor;
    current_row.created_at := now();
    current_row.updated_at := current_row.created_at;
    insert into public.pf_joint_ledger values (current_row.*) returning * into result;
  else
    select j.* into current_row from public.pf_joint_ledger j where j.id = p_id for update;
    if not found then raise no_data_found using message = 'joint record not found'; end if;
    prior_consent := jsonb_build_array(current_row.consent, current_row.consent_on, current_row.consent_method);
    current_row := pg_catalog.jsonb_populate_record(current_row, p_values);
    if current_row.consent <> 'allowed' then
      current_row.consent_recorded_by := null;
    elsif prior_consent is distinct from jsonb_build_array(current_row.consent, current_row.consent_on, current_row.consent_method) then
      current_row.consent_recorded_by := actor;
    end if;
    current_row.id := p_id;
    current_row.updated_by := actor;
    current_row.updated_at := now();
    update public.pf_joint_ledger j set
      transaction_type = current_row.transaction_type,
      neighborhood = current_row.neighborhood, name = current_row.name,
      sale_price = current_row.sale_price, deposit = current_row.deposit,
      monthly_rent = current_row.monthly_rent, source_office = current_row.source_office,
      received_on = current_row.received_on, status = current_row.status,
      area = current_row.area, floor = current_row.floor, move_in = current_row.move_in,
      source_phone = current_row.source_phone, memo = current_row.memo,
      consent = current_row.consent, consent_on = current_row.consent_on,
      consent_method = current_row.consent_method, photo_allowed = current_row.photo_allowed,
      consent_recorded_by = current_row.consent_recorded_by,
      updated_by = actor, updated_at = current_row.updated_at
    where j.id = p_id returning j.* into result;
  end if;
  return result;
end;
$$;

create function public.pf_admin_joint_set_hidden(p_id uuid, p_hidden boolean)
returns void language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  if p_id is null or p_hidden is null then
    raise exception 'joint record and hidden state required' using errcode = '22023';
  end if;
  update public.pf_joint_ledger j
     set hidden_at = case when p_hidden then coalesce(j.hidden_at, now()) end,
         updated_by = actor, updated_at = now()
   where j.id = p_id;
  if not found then raise no_data_found using message = 'joint record not found'; end if;
end;
$$;

create function public.pf_admin_joint_create_listing(p_id uuid, p_listing jsonb)
returns uuid language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  joint_row public.pf_joint_ledger;
  result uuid;
  allowed_keys constant text[] := array[
    'id','user_id','title','description','price','deposit','monthly_rent','currency',
    'property_type','address','city','district','latitude','longitude','images',
    'contact_name','contact_phone','contact_email'
  ];
  key text;
begin
  if p_id is null or p_listing is null or pg_catalog.jsonb_typeof(p_listing) <> 'object' then
    raise exception 'joint record and listing object required' using errcode = '22023';
  end if;
  for key in select pg_catalog.jsonb_object_keys(p_listing) loop
    if not key = any(allowed_keys) then
      raise exception 'unsupported property listing field: %', key using errcode = '22023';
    end if;
  end loop;
  if nullif(btrim(p_listing->>'title'), '') is null then
    raise exception 'listing title required' using errcode = '22023';
  end if;
  if p_listing ? 'images' and pg_catalog.jsonb_typeof(p_listing->'images') <> 'array' then
    raise exception 'listing images must be an array' using errcode = '22023';
  end if;

  select j.* into joint_row from public.pf_joint_ledger j where j.id = p_id for update;
  if not found then raise no_data_found using message = 'joint record not found'; end if;
  if joint_row.listing_id is not null then
    raise exception 'joint record already linked' using errcode = '23505';
  end if;
  if joint_row.hidden_at is not null or joint_row.status <> 'available' or joint_row.consent <> 'allowed' then
    raise exception 'joint record is not allowed and available' using errcode = '23514';
  end if;
  if coalesce(pg_catalog.jsonb_array_length(coalesce(p_listing->'images', '[]'::jsonb)), 0) > 0
     and not joint_row.photo_allowed then
    raise exception 'photo publication is not allowed' using errcode = '23514';
  end if;

  result := coalesce(nullif(p_listing->>'id','')::uuid, pg_catalog.gen_random_uuid());
  insert into public.property_listings(
    id, user_id, title, description, price, deposit, monthly_rent, currency,
    property_type, address, city, district, latitude, longitude, images,
    contact_name, contact_phone, contact_email
  ) values (
    result, nullif(p_listing->>'user_id','')::uuid, p_listing->>'title',
    p_listing->>'description', nullif(p_listing->>'price','')::numeric,
    nullif(p_listing->>'deposit','')::numeric, nullif(p_listing->>'monthly_rent','')::numeric,
    coalesce(nullif(p_listing->>'currency',''), 'KRW'), p_listing->>'property_type',
    p_listing->>'address', p_listing->>'city', p_listing->>'district',
    nullif(p_listing->>'latitude','')::numeric, nullif(p_listing->>'longitude','')::numeric,
    case when p_listing ? 'images' then array(select pg_catalog.jsonb_array_elements_text(p_listing->'images')) else array[]::text[] end,
    p_listing->>'contact_name', p_listing->>'contact_phone', p_listing->>'contact_email'
  );

  update public.pf_joint_ledger j
     set listing_id = result, updated_by = actor, updated_at = now()
   where j.id = p_id;
  return result;
end;
$$;

revoke all on function public.pf_joint_listing_publishable(public.pf_joint_ledger,text[]),
  public.pf_joint_guard_listing_publication(),
  public.pf_joint_guard_platform_publication(),
  public.pf_joint_queue_publication_review(),
  public.pf_admin_joint_list(),
  public.pf_admin_joint_save(uuid,jsonb),
  public.pf_admin_joint_set_hidden(uuid,boolean),
  public.pf_admin_joint_create_listing(uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_joint_list(),
  public.pf_admin_joint_save(uuid,jsonb),
  public.pf_admin_joint_set_hidden(uuid,boolean),
  public.pf_admin_joint_create_listing(uuid,jsonb)
  to authenticated;

commit;