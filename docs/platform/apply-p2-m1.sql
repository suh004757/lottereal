-- 잠실살이 Phase 2 M1 (040–045): 중개사 회원 사무소 · 회원 매물 · 신고 · 공개 뷰.
-- SQL Editor only, after apply-m1.sql. Never run as a background job.
-- Additive: creates new pf_ objects only. No existing table, policy or function is altered.
-- Base tables grant nothing to anon/authenticated; every write goes through the RPCs below,
-- and the public reads one narrow view. Design: docs/platform/SDD-phase2.md §4–§5.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regprocedure('public.pf_h1_display_valid(jsonb,text)') is null
    or to_regprocedure('public.pf_require_admin()') is null
    or not exists(select from pg_extension where extname = 'pgcrypto') then
    raise exception 'P2-M1 prerequisite missing: apply M1 first';
  end if;
  if exists(select from (values ('public.pf_offices'),('public.pf_office_events'),('public.pf_office_members'),
      ('public.pf_office_invites'),('public.pf_member_listings'),('public.pf_member_listing_events'),
      ('public.pf_listing_reports'),('public.pf_public_member_listings')) as names(name)
      where to_regclass(name) is not null) then
    raise exception 'P2-M1 existing or partially installed; reconcile manually';
  end if;
end $$;

-- Seoul calendar day; legal clocks (sanctions, evidence dates) run on it.
create function public.pf_seoul_today() returns date
language sql stable set search_path = pg_catalog as $$
  select (statement_timestamp() at time zone 'Asia/Seoul')::date;
$$;
revoke all on function public.pf_seoul_today() from public, anon, authenticated, service_role;

-- Admin from the browser, or the Hermes registry job with the server-side service key.
create function public.pf_require_admin_or_service() returns uuid
language plpgsql stable set search_path = pg_catalog, public, auth as $$
begin
  -- Inside SECURITY DEFINER current_user is the owner, so read the signed JWT role instead.
  if coalesce(auth.jwt()->>'role', '') = 'service_role' then return null; end if;
  return public.pf_require_admin();
end;
$$;
revoke all on function public.pf_require_admin_or_service() from public, anon, authenticated, service_role;

-- 040_pf_offices ------------------------------------------------------------
create table public.pf_offices (
  id uuid primary key default gen_random_uuid(),
  registration_no text not null unique check (registration_no = btrim(registration_no) and char_length(registration_no) between 5 and 40),
  office_name text not null check (office_name = btrim(office_name) and char_length(office_name) between 2 and 80),
  address text not null check (address = btrim(address) and char_length(address) between 5 and 160),
  representative text not null check (representative = btrim(representative) and char_length(representative) between 2 and 30),
  registered_phone text not null check (registered_phone ~ '^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$'),
  is_operator boolean not null default false,
  registry_status text not null default '미확인' check (registry_status in ('영업','휴업','폐업','등록취소','미확인')),
  registry_source text check (registry_source in ('seoul_api','land_seoul','registrar')),
  registry_checked_at timestamptz,
  -- "처분 있음" is not "업무정지": keep the type and dates, and let a person review the rest.
  sanction_type text check (sanction_type = btrim(sanction_type) and char_length(sanction_type) between 1 and 40),
  sanction_from date,
  sanction_to date,
  sanction_reviewed_by uuid,
  sanction_reviewed_at timestamptz,
  -- Certificates are looked at, not stored; only who checked and when (Q9 decides any file).
  documents_checked_by uuid not null,
  documents_checked_at timestamptz not null,
  representative_checked_by uuid not null,
  representative_checked_at timestamptz not null,
  status text not null default 'invited' check (status in ('invited','active','suspended','left')),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((sanction_type is null) = (sanction_from is null)),
  check (sanction_type is not null or sanction_to is null),
  check (sanction_to is null or sanction_to >= sanction_from),
  check ((sanction_reviewed_by is null) = (sanction_reviewed_at is null)),
  check ((registry_source is null) = (registry_checked_at is null))
);
create unique index pf_offices_one_operator on public.pf_offices(is_operator) where is_operator;

create table public.pf_office_events (
  id bigint generated always as identity primary key,
  office_id uuid not null references public.pf_offices(id),
  actor_id uuid,
  action text not null check (action in ('create','registry','sanction_review','status','invite','member_join','member_remove')),
  detail jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index pf_office_events_office on public.pf_office_events(office_id, id);

-- An office may be shown only while every one of these holds. The view repeats this
-- inline so the public role needs no function grant.
create function public.pf_office_open(o public.pf_offices) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select o.status = 'active' and o.registry_status = '영업' and o.registry_checked_at is not null
    and (o.sanction_type is null
      or o.sanction_to < public.pf_seoul_today()
      or (o.sanction_type not like '%업무정지%' and o.sanction_reviewed_at is not null)
      or (o.sanction_type like '%업무정지%' and o.sanction_from > public.pf_seoul_today() and o.sanction_reviewed_at is not null));
$$;
revoke all on function public.pf_office_open(public.pf_offices) from public, anon, authenticated, service_role;

-- 041_pf_office_members ------------------------------------------------------
create table public.pf_office_invites (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.pf_offices(id),
  role text not null check (role in ('대표','소속공인중개사','중개보조원')),
  display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 2 and 30),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  claimed_by uuid,
  claimed_at timestamptz,
  check ((claimed_by is null) = (claimed_at is null))
);

create table public.pf_office_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  office_id uuid not null references public.pf_offices(id),
  role text not null check (role in ('대표','소속공인중개사','중개보조원')),
  display_name text not null,
  invite_id uuid not null unique references public.pf_office_invites(id),
  joined_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  removed_by uuid,
  check ((removed_at is null) = (removed_by is null))
);
create unique index pf_office_members_one_office on public.pf_office_members(user_id) where removed_at is null;

-- 042_pf_member_listings -----------------------------------------------------
create table public.pf_member_listings (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.pf_offices(id),
  posted_by uuid not null,
  transaction_type text not null check (transaction_type in ('매매','전세','월세')),
  legal_display jsonb not null,
  title text not null check (title = btrim(title) and char_length(title) between 4 and 60),
  description text check (char_length(description) <= 1000),
  photo_paths text[] not null default '{}' check (cardinality(photo_paths) <= 20),
  co_brokerage boolean not null default false,
  -- Q10: who asked for the ad and on what terms, and what the price was checked against.
  mandate_basis jsonb not null,
  price_basis jsonb not null,
  -- Q13: who visited. Operator visit is recorded by the operator only.
  operator_visit jsonb,
  member_visit jsonb,
  last_confirmed_at timestamptz not null default clock_timestamp(),
  status text not null default 'active' check (status in ('active','paused','unlisted','completed')),
  status_source text not null default 'member' check (status_source in
    ('member','report','mandate_withdrawn','deal_completed','authority_notice','registry','recheck_expired','admin')),
  status_reason text check (char_length(status_reason) <= 300),
  status_changed_at timestamptz not null default clock_timestamp(),
  -- When an authority or party told us the deal closed: the 3-day removal clock (부당광고 고시 §5).
  notice_received_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index pf_member_listings_office on public.pf_member_listings(office_id, status);
create index pf_member_listings_public on public.pf_member_listings(last_confirmed_at desc) where status = 'active';

create table public.pf_member_listing_events (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.pf_member_listings(id),
  actor_id uuid,
  action text not null check (action in ('post','edit','confirm','pause','resume','unlist','complete','visit','report')),
  source text,
  reason text check (char_length(reason) <= 300),
  -- The ad as the public saw it at this moment, office legal details included.
  snapshot jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index pf_member_listing_events_listing on public.pf_member_listing_events(listing_id, id);

create function public.pf_events_append_only() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'audit records are append-only' using errcode = '42501';
end;
$$;
revoke all on function public.pf_events_append_only() from public, anon, authenticated, service_role;
create trigger pf_office_events_append_only before update or delete on public.pf_office_events
  for each row execute function public.pf_events_append_only();
create trigger pf_member_listing_events_append_only before update or delete on public.pf_member_listing_events
  for each row execute function public.pf_events_append_only();

-- 043_pf_listing_reports -----------------------------------------------------
-- Anyone may report without leaving contact details.
create table public.pf_listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.pf_member_listings(id),
  kind text not null check (kind in ('거래완료','허위·과장','연락 안 됨','기타')),
  note text check (char_length(note) <= 300),
  status text not null default 'new' check (status in ('new','kept','removed')),
  created_at timestamptz not null default clock_timestamp(),
  resolved_by uuid,
  resolved_at timestamptz,
  check ((status = 'new') = (resolved_at is null)),
  check ((resolved_by is null) = (resolved_at is null))
);
create index pf_listing_reports_open on public.pf_listing_reports(listing_id) where status = 'new';
create index pf_listing_reports_recent on public.pf_listing_reports(created_at);

alter table public.pf_offices enable row level security;
alter table public.pf_office_events enable row level security;
alter table public.pf_office_invites enable row level security;
alter table public.pf_office_members enable row level security;
alter table public.pf_member_listings enable row level security;
alter table public.pf_member_listing_events enable row level security;
alter table public.pf_listing_reports enable row level security;
revoke all on public.pf_offices, public.pf_office_events, public.pf_office_invites, public.pf_office_members,
  public.pf_member_listings, public.pf_member_listing_events, public.pf_listing_reports
  from public, anon, authenticated, service_role;

-- 044_pf_public_member_listings ----------------------------------------------
-- Office legal fields come from pf_offices, never from the listing row (Q11).
create view public.pf_public_member_listings with (security_barrier = true) as
  select l.id, l.transaction_type, l.legal_display, l.title, l.description, l.photo_paths, l.co_brokerage,
    l.last_confirmed_at,
    (l.operator_visit->>'visited_on')::date as operator_visited_on, l.operator_visit->>'scope' as operator_visit_scope,
    (l.member_visit->>'visited_on')::date as member_visited_on, l.member_visit->>'scope' as member_visit_scope,
    o.office_name, o.address as office_address, o.registration_no, o.registered_phone, o.representative,
    o.is_operator
  from public.pf_member_listings l
  join public.pf_offices o on o.id = l.office_id
  where l.status = 'active'
    and l.last_confirmed_at > statement_timestamp() - interval '30 days'
    and o.status = 'active' and o.registry_status = '영업' and o.registry_checked_at is not null
    and (o.sanction_type is null
      or o.sanction_to < (statement_timestamp() at time zone 'Asia/Seoul')::date
      or (o.sanction_type not like '%업무정지%' and o.sanction_reviewed_at is not null)
      or (o.sanction_type like '%업무정지%' and o.sanction_from > (statement_timestamp() at time zone 'Asia/Seoul')::date
          and o.sanction_reviewed_at is not null));
revoke all on public.pf_public_member_listings from public, anon, authenticated, service_role;
grant select on public.pf_public_member_listings to anon, authenticated;

-- 045_pf_member_rpcs ---------------------------------------------------------
create function public.pf_member_listing_snapshot(target uuid) returns jsonb
language sql stable set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'listing', to_jsonb(l) - 'posted_by',
    'office', jsonb_build_object('office_name', o.office_name, 'address', o.address,
      'registration_no', o.registration_no, 'registered_phone', o.registered_phone,
      'representative', o.representative, 'open', public.pf_office_open(o)))
  from public.pf_member_listings l join public.pf_offices o on o.id = l.office_id where l.id = target;
$$;
revoke all on function public.pf_member_listing_snapshot(uuid) from public, anon, authenticated, service_role;

create function public.pf_log_listing(target uuid, actor uuid, act text, src text, why text) returns void
language sql set search_path = pg_catalog, public as $$
  insert into public.pf_member_listing_events(listing_id, actor_id, action, source, reason, snapshot)
    values (target, actor, act, src, why, public.pf_member_listing_snapshot(target));
$$;
revoke all on function public.pf_log_listing(uuid,uuid,text,text,text) from public, anon, authenticated, service_role;

create function public.pf_valid_past_date(v jsonb) returns boolean
language plpgsql stable set search_path = pg_catalog, public as $$
begin
  if jsonb_typeof(v) is distinct from 'string' or v#>>'{}' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  return coalesce(to_char((v#>>'{}')::date, 'YYYY-MM-DD') = v#>>'{}' and (v#>>'{}')::date <= public.pf_seoul_today(), false);
exception when invalid_datetime_format or datetime_field_overflow then return false;
end;
$$;
revoke all on function public.pf_valid_past_date(jsonb) from public, anon, authenticated, service_role;

create function public.pf_valid_text(v jsonb, max_len int) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(v) = 'string' and char_length(btrim(v#>>'{}')) between 1 and max_len, false);
$$;
revoke all on function public.pf_valid_text(jsonb,int) from public, anon, authenticated, service_role;

-- {client_role, requested_on, scope[, co_broker_office]}: who asked us to advertise, when, on what terms.
create function public.pf_valid_mandate(m jsonb) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select coalesce(jsonb_typeof(m) = 'object'
    and (m - array['client_role','requested_on','scope','co_broker_office']) = '{}'::jsonb
    and m->>'client_role' in ('소유자','임차인','공동중개사무소')
    and public.pf_valid_past_date(m->'requested_on')
    and public.pf_valid_text(m->'scope', 300)
    and ((m->>'client_role' = '공동중개사무소') = public.pf_valid_text(m->'co_broker_office', 80))
    and (m->>'client_role' = '공동중개사무소' or not m ? 'co_broker_office'), false);
$$;
revoke all on function public.pf_valid_mandate(jsonb) from public, anon, authenticated, service_role;

-- {kind, checked_on[, note]}: what the advertised price was checked against.
create function public.pf_valid_price_basis(p jsonb) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select coalesce(jsonb_typeof(p) = 'object'
    and (p - array['kind','checked_on','note']) = '{}'::jsonb
    and p->>'kind' in ('의뢰인 제시','계약서 확인','등기·공부 확인','기타')
    and public.pf_valid_past_date(p->'checked_on')
    and (not p ? 'note' or public.pf_valid_text(p->'note', 300))
    and (p->>'kind' <> '기타' or p ? 'note'), false);
$$;
revoke all on function public.pf_valid_price_basis(jsonb) from public, anon, authenticated, service_role;

-- {visited_on, visitor, scope}
create function public.pf_valid_visit(v jsonb) returns boolean
language sql stable set search_path = pg_catalog, public as $$
  select coalesce(jsonb_typeof(v) = 'object' and (v - array['visited_on','visitor','scope']) = '{}'::jsonb
    and public.pf_valid_past_date(v->'visited_on') and public.pf_valid_text(v->'visitor', 30)
    and public.pf_valid_text(v->'scope', 300), false);
$$;
revoke all on function public.pf_valid_visit(jsonb) from public, anon, authenticated, service_role;

-- The caller's membership; posting roles only when for_posting.
create function public.pf_my_membership(for_posting boolean) returns public.pf_office_members
language plpgsql stable set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members;
begin
  select * into m from public.pf_office_members where user_id = auth.uid() and removed_at is null;
  if auth.uid() is null or not found then raise exception 'office member required' using errcode = '42501'; end if;
  if for_posting and m.role = '중개보조원' then raise exception 'assistants cannot post' using errcode = '42501'; end if;
  return m;
end;
$$;
revoke all on function public.pf_my_membership(boolean) from public, anon, authenticated, service_role;

-- New posts need an open office whose registry check is fresh (source updates "as needed").
create function public.pf_require_posting_office(target uuid) returns void
language plpgsql stable set search_path = pg_catalog, public as $$
declare o public.pf_offices;
begin
  select * into o from public.pf_offices where id = target;
  if not found or not public.pf_office_open(o) or o.registry_checked_at < statement_timestamp() - interval '7 days' then
    raise exception 'office not cleared for posting' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.pf_require_posting_office(uuid) from public, anon, authenticated, service_role;

-- Admin: offices ---------------------------------------------------------------
create function public.admin_create_office(payload jsonb) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  result uuid;
begin
  if jsonb_typeof(payload) is distinct from 'object'
    or (payload - array['registration_no','office_name','address','representative','registered_phone',
        'is_operator','documents_checked','representative_checked']) <> '{}'::jsonb
    or payload->'documents_checked' is distinct from 'true'::jsonb
    or payload->'representative_checked' is distinct from 'true'::jsonb then
    raise exception 'office details or checks missing' using errcode = '22023';
  end if;
  insert into public.pf_offices(registration_no, office_name, address, representative, registered_phone, is_operator,
      documents_checked_by, documents_checked_at, representative_checked_by, representative_checked_at, created_by)
    values (payload->>'registration_no', payload->>'office_name', payload->>'address', payload->>'representative',
      payload->>'registered_phone', coalesce((payload->>'is_operator')::boolean, false),
      actor, clock_timestamp(), actor, clock_timestamp(), actor)
    returning id into result;
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values (result, actor, 'create', payload - array['documents_checked','representative_checked']);
  return result;
end;
$$;

-- Registry result from the Seoul data, the land.seoul screen, or the registrar.
-- A changed sanction clears the previous review, so a person looks again.
create function public.admin_record_office_registry(office_id uuid, registry_status text, source text,
  sanction_type text default null, sanction_from date default null, sanction_to date default null,
  note text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin_or_service();
  o public.pf_offices;
  same_sanction boolean;
begin
  select * into o from public.pf_offices where id = $1 for update;
  if not found then raise exception 'office unavailable' using errcode = '22023'; end if;
  if char_length($7) > 300 then raise exception 'invalid registry note' using errcode = '22023'; end if;
  same_sanction := o.sanction_type is not distinct from $4 and o.sanction_from is not distinct from $5
    and o.sanction_to is not distinct from $6;
  update public.pf_offices set registry_status = $2, registry_source = $3, registry_checked_at = clock_timestamp(),
    sanction_type = $4, sanction_from = $5, sanction_to = $6,
    sanction_reviewed_by = case when same_sanction then o.sanction_reviewed_by end,
    sanction_reviewed_at = case when same_sanction then o.sanction_reviewed_at end,
    updated_at = clock_timestamp()
    where id = $1;
  -- Every check is kept, unchanged ones too: who looked, when, where and what they saw.
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values ($1, actor, 'registry', jsonb_build_object('registry_status', $2, 'source', $3,
      'sanction_type', $4, 'sanction_from', $5, 'sanction_to', $6, 'previous_status', o.registry_status,
      'changed', not (o.registry_status = $2 and same_sanction), 'note', nullif(btrim($7), '')));
end;
$$;

-- A person read the sanction and decided it does not stop advertising (never for an active 업무정지).
create function public.admin_review_office_sanction(office_id uuid, note text) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  o public.pf_offices;
begin
  select * into o from public.pf_offices where id = $1 for update;
  if not found or o.sanction_type is null or not public.pf_valid_text(to_jsonb($2), 300)
    or (o.sanction_type like '%업무정지%' and o.sanction_from <= public.pf_seoul_today()
        and (o.sanction_to is null or o.sanction_to >= public.pf_seoul_today())) then
    raise exception 'sanction review not allowed' using errcode = '22023';
  end if;
  update public.pf_offices set sanction_reviewed_by = actor, sanction_reviewed_at = clock_timestamp(),
    updated_at = clock_timestamp() where id = $1;
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values ($1, actor, 'sanction_review', jsonb_build_object('sanction_type', o.sanction_type, 'note', $2));
end;
$$;

create function public.admin_set_office_status(office_id uuid, new_status text, reason text) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  old_status text;
begin
  if new_status not in ('active','suspended','left') or not public.pf_valid_text(to_jsonb(reason), 300) then
    raise exception 'invalid office status' using errcode = '22023';
  end if;
  select status into old_status from public.pf_offices where id = $1 for update;
  if not found then raise exception 'office unavailable' using errcode = '22023'; end if;
  update public.pf_offices set status = new_status, updated_at = clock_timestamp() where id = $1;
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values ($1, actor, 'status', jsonb_build_object('from', old_status, 'to', new_status, 'reason', reason));
end;
$$;

-- Role and name were checked by a person against land.seoul before the invite is issued.
create function public.admin_issue_office_invite(office_id uuid, role text, display_name text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  crypto_schema text;
  token text;
  issued_at timestamptz := clock_timestamp();
begin
  perform 1 from public.pf_offices o where o.id = $1 and o.status in ('invited','active');
  if not found or role not in ('대표','소속공인중개사','중개보조원') then
    raise exception 'invite unavailable' using errcode = '22023';
  end if;
  select n.nspname into strict crypto_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(24), ''hex'')', crypto_schema) into token;
  insert into public.pf_office_invites(office_id, role, display_name, token_hash, created_by, created_at, expires_at)
    values ($1, $2, $3, encode(sha256(convert_to(token, 'UTF8')), 'hex'), actor, issued_at, issued_at + interval '7 days');
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values ($1, actor, 'invite', jsonb_build_object('role', $2, 'display_name', $3));
  return token;
end;
$$;

create function public.admin_remove_office_member(member_id uuid, reason text) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  m public.pf_office_members;
begin
  select * into m from public.pf_office_members where id = $1 and removed_at is null for update;
  if not found or not public.pf_valid_text(to_jsonb(reason), 300) then
    raise exception 'member unavailable' using errcode = '22023';
  end if;
  update public.pf_office_members set removed_at = clock_timestamp(), removed_by = actor where id = $1;
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values (m.office_id, actor, 'member_remove', jsonb_build_object('role', m.role, 'reason', reason));
end;
$$;

create function public.admin_list_offices() returns setof public.pf_offices
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query select o.* from public.pf_offices o order by o.office_name, o.id;
end;
$$;

-- Member: joining ------------------------------------------------------------------
create function public.claim_office_invite(token text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := auth.uid();
  invite public.pf_office_invites;
begin
  if actor is not null and token ~ '^[0-9a-f]{48}$' then
    select i.* into invite from public.pf_office_invites i
      where i.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') for update;
    if found and invite.claimed_at is null and invite.expires_at > clock_timestamp()
      and not exists(select from public.pf_office_members m where m.user_id = actor and m.removed_at is null) then
      update public.pf_office_invites set claimed_by = actor, claimed_at = clock_timestamp() where id = invite.id;
      insert into public.pf_office_members(user_id, office_id, role, display_name, invite_id)
        values (actor, invite.office_id, invite.role, invite.display_name, invite.id);
      insert into public.pf_office_events(office_id, actor_id, action, detail)
        values (invite.office_id, actor, 'member_join', jsonb_build_object('role', invite.role));
      return invite.office_id;
    end if;
  end if;
  raise exception 'invalid_or_expired' using errcode = '22023';
end;
$$;

-- Member: listings -------------------------------------------------------------------
-- Extra disclosure fields for member ads: lot number, floor band, parking basis, itemised flat fee.
create function public.pf_member_display_valid(d jsonb, tx text) returns boolean
language plpgsql immutable set search_path = pg_catalog, public as $$
declare k text; v jsonb; fee numeric; total numeric := 0; basis text;
begin
  if jsonb_typeof(d) is distinct from 'object' then return false; end if;
  if d ? 'floor_band' and (d ? 'floor' or jsonb_typeof(d->'floor_band') <> 'string' or d->>'floor_band' not in ('저층','중층','고층')) then return false; end if;
  if jsonb_typeof(d->'parking_basis') is distinct from 'string' or d->>'parking_basis' not in ('세대당','건축물대장상 총')
    or jsonb_typeof(d->'parking') is distinct from 'number' then return false; end if;
  if (d->>'parking')::numeric < 0 or (d->>'parking_basis' = '세대당' and (d->>'parking')::numeric > 100)
    or (d->>'parking_basis' <> '세대당' and ((d->>'parking')::numeric <> trunc((d->>'parking')::numeric) or (d->>'parking')::numeric > 100000)) then return false; end if;
  if not public.pf_h1_display_valid((d - array['floor_band','parking_basis','fee_items','fee_unitemized','fee_includes']) || '{"parking":0}'::jsonb
    || case when d ? 'floor_band' then '{"floor":1}'::jsonb else '{}'::jsonb end, tx) then return false; end if;
  if d->>'location' !~ '(잠실|신천|송파)동\s+(산\s*)?[0-9]+(-[0-9]+)?($|[^0-9-])'
    or d->>'location' ~ '(잠실|신천|송파)동\s+[0-9]+\s*동' or d->>'location' ~ '[0-9]\s*호($|[^가-힣])' then return false; end if;
  -- Apartments must name the building ("단일동" for a one-building complex).
  if d->>'use' ~ '(아파트|공동주택)' and d->>'location' !~ '동\s+(산\s*)?[0-9]+(-[0-9]+)?[^0-9-].*[0-9A-Za-z가-힣]\s*동($|[^가-힣])' then return false; end if;
  fee := (d->>'fee')::numeric; basis := d->>'fee_basis';
  if basis not in ('정액 관리비','사용량에 따라 부과','관리비 없음') or (basis = '관리비 없음') <> (fee = 0) then return false; end if;
  if d ? 'fee_unitemized' and (d->'fee_unitemized' <> 'true'::jsonb or d ? 'fee_items' or basis <> '정액 관리비') then return false; end if;
  -- A metered fee names what it covers; no per-item amounts are asked.
  if (basis = '사용량에 따라 부과') <> (d ? 'fee_includes') then return false; end if;
  if d ? 'fee_includes' then
    if jsonb_typeof(d->'fee_includes') <> 'array' or jsonb_array_length(d->'fee_includes') = 0
      or exists(select from jsonb_array_elements(d->'fee_includes') as x(v) where jsonb_typeof(x.v) <> 'string'
        or x.v#>>'{}' not in ('공용','전기','수도','가스','난방','인터넷','TV','기타'))
      or (select count(*) <> count(distinct x.v) from jsonb_array_elements(d->'fee_includes') as x(v)) then return false; end if;
  end if;
  if d ? 'fee_items' then
    if jsonb_typeof(d->'fee_items') <> 'object' or d->'fee_items' = '{}'::jsonb or basis <> '정액 관리비' then return false; end if;
    for k, v in select * from jsonb_each(d->'fee_items') loop
      if k not in ('공용','전기','수도','가스','난방','인터넷','TV','기타') or jsonb_typeof(v) <> 'number' then return false; end if;
      if (v#>>'{}')::numeric < 0 then return false; end if;
      total := total + (v#>>'{}')::numeric;
    end loop;
    if total > fee then return false; end if;
  elsif basis = '정액 관리비' and fee >= 10 and not d ? 'fee_unitemized' then return false;
  end if;
  return true;
end;
$$;
revoke all on function public.pf_member_display_valid(jsonb,text) from public, anon, authenticated, service_role;

create function public.pf_check_listing_payload(p jsonb, office uuid) returns void
language plpgsql stable set search_path = pg_catalog, public as $$
declare path text;
begin
  if jsonb_typeof(p) is distinct from 'object'
    or (p - array['transaction_type','legal_display','title','description','photo_paths','co_brokerage',
        'mandate_basis','price_basis']) <> '{}'::jsonb
    or public.pf_member_display_valid(p->'legal_display', p->>'transaction_type') is not true
    or (p->'legal_display' ? 'fee_unitemized' and not public.pf_valid_text(p->'price_basis'->'note', 300))
    or not public.pf_valid_text(p->'title', 60)
    or (p ? 'description' and jsonb_typeof(p->'description') is distinct from 'string')
    or (p ? 'co_brokerage' and jsonb_typeof(p->'co_brokerage') is distinct from 'boolean')
    or not public.pf_valid_mandate(p->'mandate_basis')
    or not public.pf_valid_price_basis(p->'price_basis') then
    raise exception 'mandatory advertising fields or evidence missing' using errcode = '22023';
  end if;
  if p ? 'photo_paths' then
    if jsonb_typeof(p->'photo_paths') is distinct from 'array' then
      raise exception 'invalid photo paths' using errcode = '22023';
    end if;
    for path in select jsonb_array_elements_text(p->'photo_paths') loop
      if path !~ ('^member/' || office::text || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$') then
        raise exception 'invalid photo paths' using errcode = '22023';
      end if;
    end loop;
  end if;
end;
$$;
revoke all on function public.pf_check_listing_payload(jsonb,uuid) from public, anon, authenticated, service_role;

create function public.member_post_listing(payload jsonb) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  result uuid;
begin
  perform 1 from public.pf_offices where id = m.office_id for share;
  perform public.pf_require_posting_office(m.office_id);
  perform public.pf_check_listing_payload(payload, m.office_id);
  insert into public.pf_member_listings(office_id, posted_by, transaction_type, legal_display, title, description,
      photo_paths, co_brokerage, mandate_basis, price_basis)
    values (m.office_id, m.user_id, payload->>'transaction_type', payload->'legal_display', btrim(payload->>'title'),
      payload->>'description',
      coalesce(array(select jsonb_array_elements_text(payload->'photo_paths')), '{}'),
      coalesce((payload->>'co_brokerage')::boolean, false), payload->'mandate_basis', payload->'price_basis')
    returning id into result;
  perform public.pf_log_listing(result, m.user_id, 'post', 'member', null);
  return result;
end;
$$;

create function public.pf_lock_own_listing(target uuid, m public.pf_office_members) returns public.pf_member_listings
language plpgsql set search_path = pg_catalog, public as $$
declare l public.pf_member_listings;
begin
  select * into l from public.pf_member_listings where id = target and office_id = m.office_id for update;
  if not found then raise exception 'listing unavailable' using errcode = '22023'; end if;
  return l;
end;
$$;
revoke all on function public.pf_lock_own_listing(uuid, public.pf_office_members) from public, anon, authenticated, service_role;

-- Editing counts as re-confirming. A paused listing stays paused until the operator resumes it.
create function public.member_update_listing(listing_id uuid, payload jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  l public.pf_member_listings := public.pf_lock_own_listing($1, m);
begin
  if l.status not in ('active','paused') then raise exception 'listing closed' using errcode = '22023'; end if;
  perform public.pf_require_posting_office(m.office_id);
  perform public.pf_check_listing_payload(payload, m.office_id);
  update public.pf_member_listings set transaction_type = payload->>'transaction_type',
    legal_display = payload->'legal_display', title = btrim(payload->>'title'), description = payload->>'description',
    photo_paths = coalesce(array(select jsonb_array_elements_text(payload->'photo_paths')), '{}'),
    co_brokerage = coalesce((payload->>'co_brokerage')::boolean, false),
    mandate_basis = payload->'mandate_basis', price_basis = payload->'price_basis',
    last_confirmed_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = $1;
  perform public.pf_log_listing($1, m.user_id, 'edit', 'member', null);
end;
$$;

create function public.member_confirm_listing(listing_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  l public.pf_member_listings := public.pf_lock_own_listing($1, m);
begin
  if l.status <> 'active' then raise exception 'listing not active' using errcode = '22023'; end if;
  perform public.pf_require_posting_office(m.office_id);
  update public.pf_member_listings set last_confirmed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
  perform public.pf_log_listing($1, m.user_id, 'confirm', 'member', null);
end;
$$;

-- Ending an ad is always allowed, even for a suspended office.
create function public.member_close_listing(listing_id uuid, new_status text, source text, reason text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(false);
  l public.pf_member_listings := public.pf_lock_own_listing($1, m);
begin
  if new_status not in ('unlisted','completed') or source not in ('member','mandate_withdrawn','deal_completed')
    or (new_status = 'completed') <> (source = 'deal_completed') or char_length(reason) > 300 then
    raise exception 'invalid listing status' using errcode = '22023';
  end if;
  if l.status in ('unlisted','completed') then return; end if;
  update public.pf_member_listings set status = new_status, status_source = source, status_reason = reason,
    status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
  perform public.pf_log_listing($1, auth.uid(), case new_status when 'completed' then 'complete' else 'unlist' end, source, reason);
end;
$$;

create function public.member_record_visit(listing_id uuid, visit jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  l public.pf_member_listings := public.pf_lock_own_listing($1, m);
begin
  if not public.pf_valid_visit(visit) then raise exception 'visit evidence missing' using errcode = '22023'; end if;
  update public.pf_member_listings set member_visit = visit, updated_at = clock_timestamp() where id = $1;
  perform public.pf_log_listing($1, m.user_id, 'visit', 'member', null);
end;
$$;

create function public.member_list_my_listings() returns setof public.pf_member_listings
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  return query select l.* from public.pf_member_listings l where l.office_id = m.office_id
    order by l.status_changed_at desc, l.id;
end;
$$;

-- The office page needs the caller's own office and role before it shows posting controls.
create function public.member_my_office_context() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  return jsonb_build_object('office_id', m.office_id, 'role', m.role);
end;
$$;

-- Public: reports ---------------------------------------------------------------------
-- 거래완료 and 허위·과장 pause the ad at once; the operator then checks and resumes or removes it.
create function public.report_member_listing(listing_id uuid, kind text, note text default null) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  l public.pf_member_listings;
begin
  if kind is null or kind not in ('거래완료','허위·과장','연락 안 됨','기타') or char_length(note) > 300 then
    raise exception 'invalid report' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('pf_listing_reports'));
  if (select count(*) from public.pf_listing_reports r where r.created_at > clock_timestamp() - interval '1 hour') >= 30 then
    raise exception 'report limit reached' using errcode = 'P0001';
  end if;
  select * into l from public.pf_member_listings where id = $1 for update;
  if not found or l.status <> 'active' then raise exception 'listing unavailable' using errcode = '22023'; end if;
  insert into public.pf_listing_reports(listing_id, kind, note) values ($1, kind, nullif(btrim(note), ''));
  if kind in ('거래완료','허위·과장') then
    update public.pf_member_listings set status = 'paused', status_source = 'report', status_reason = kind,
      status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
    perform public.pf_log_listing($1, null, 'pause', 'report', kind);
  else
    perform public.pf_log_listing($1, null, 'report', 'report', kind);
  end if;
end;
$$;

-- Admin: listings ----------------------------------------------------------------------
create function public.admin_pause_member_listing(listing_id uuid, source text, reason text,
  notice_received_at timestamptz default null) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  l public.pf_member_listings;
begin
  if source not in ('report','mandate_withdrawn','deal_completed','authority_notice','registry','admin')
    or not public.pf_valid_text(to_jsonb(reason), 300) or $4 > clock_timestamp() then
    raise exception 'invalid pause' using errcode = '22023';
  end if;
  select * into l from public.pf_member_listings where id = $1 for update;
  if not found or l.status not in ('active','paused') then raise exception 'listing unavailable' using errcode = '22023'; end if;
  update public.pf_member_listings set status = 'paused', status_source = source, status_reason = reason,
    notice_received_at = coalesce($4, l.notice_received_at),
    status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
  perform public.pf_log_listing($1, actor, 'pause', source, reason);
end;
$$;

create function public.admin_resume_member_listing(listing_id uuid, reason text) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  l public.pf_member_listings;
begin
  if not public.pf_valid_text(to_jsonb(reason), 300) then raise exception 'reason required' using errcode = '22023'; end if;
  select * into l from public.pf_member_listings where id = $1 for update;
  if not found or l.status <> 'paused' or l.notice_received_at is not null then
    raise exception 'listing cannot resume' using errcode = '22023';
  end if;
  update public.pf_member_listings set status = 'active', status_source = 'admin', status_reason = reason,
    status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
  update public.pf_listing_reports set status = 'kept', resolved_by = actor, resolved_at = clock_timestamp()
    where pf_listing_reports.listing_id = $1 and status = 'new';
  perform public.pf_log_listing($1, actor, 'resume', 'admin', reason);
end;
$$;

create function public.admin_close_member_listing(listing_id uuid, new_status text, source text, reason text)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  l public.pf_member_listings;
begin
  if new_status not in ('unlisted','completed')
    or source not in ('report','mandate_withdrawn','deal_completed','authority_notice','registry','admin')
    or not public.pf_valid_text(to_jsonb(reason), 300) then
    raise exception 'invalid listing status' using errcode = '22023';
  end if;
  select * into l from public.pf_member_listings where id = $1 for update;
  if not found then raise exception 'listing unavailable' using errcode = '22023'; end if;
  if l.status in ('unlisted','completed') then return; end if;
  update public.pf_member_listings set status = new_status, status_source = source, status_reason = reason,
    status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
  update public.pf_listing_reports set status = 'removed', resolved_by = actor, resolved_at = clock_timestamp()
    where pf_listing_reports.listing_id = $1 and status = 'new';
  perform public.pf_log_listing($1, actor, case new_status when 'completed' then 'complete' else 'unlist' end, source, reason);
end;
$$;

create function public.admin_record_operator_visit(listing_id uuid, visit jsonb) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  if not public.pf_valid_visit(visit) then raise exception 'visit evidence missing' using errcode = '22023'; end if;
  update public.pf_member_listings set operator_visit = visit, updated_at = clock_timestamp()
    where id = $1 and status in ('active','paused');
  if not found then raise exception 'listing unavailable' using errcode = '22023'; end if;
  perform public.pf_log_listing($1, actor, 'visit', 'admin', null);
end;
$$;

-- 「중단 대기」: paused ads, open reports, and how long since a deal notice arrived.
create function public.admin_member_listing_queue()
returns table(listing_id uuid, office_name text, title text, status text, status_source text, status_reason text,
  status_changed_at timestamptz, notice_received_at timestamptz, notice_age interval, open_reports bigint,
  last_confirmed_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query
    select l.id, o.office_name, l.title, l.status, l.status_source, l.status_reason, l.status_changed_at,
      l.notice_received_at, clock_timestamp() - l.notice_received_at,
      (select count(*) from public.pf_listing_reports r where r.listing_id = l.id and r.status = 'new'),
      l.last_confirmed_at
    from public.pf_member_listings l join public.pf_offices o on o.id = l.office_id
    where l.status = 'paused'
      or exists(select from public.pf_listing_reports r where r.listing_id = l.id and r.status = 'new')
      or (l.status = 'active' and l.last_confirmed_at < clock_timestamp() - interval '25 days')
    order by l.notice_received_at nulls last, l.status_changed_at;
end;
$$;

create function public.admin_list_member_listing_events(listing_id uuid) returns setof public.pf_member_listing_events
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query select e.* from public.pf_member_listing_events e where e.listing_id = $1 order by e.id;
end;
$$;

-- System: 45 days without confirmation ends the ad. No cron is registered by this file.
create function public.pf_expire_member_listings() returns integer
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  target uuid;
  n integer := 0;
begin
  perform public.pf_require_admin_or_service();
  for target in select id from public.pf_member_listings
      where status in ('active','paused') and notice_received_at is null
        and last_confirmed_at < clock_timestamp() - interval '45 days' for update loop
    update public.pf_member_listings set status = 'unlisted', status_source = 'recheck_expired',
      status_reason = '45일 동안 재확인 없음', status_changed_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = target;
    perform public.pf_log_listing(target, null, 'unlist', 'recheck_expired', null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- System: offices the daily registry job compares (Hermes, service_role). Only the
-- registration number leaves the table; names, people and phones stay behind.
create function public.pf_registry_targets()
returns table(id uuid, registration_no text, registry_status text, registry_checked_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin_or_service();
  return query select o.id, o.registration_no, o.registry_status, o.registry_checked_at
    from public.pf_offices o where o.status <> 'left' order by o.registry_checked_at nulls first, o.id;
end;
$$;

-- Grants: nothing by default, then exactly the entry points each role uses.
do $$
declare f text;
begin
  foreach f in array array[
    'admin_create_office(jsonb)','admin_record_office_registry(uuid,text,text,text,date,date,text)',
    'admin_review_office_sanction(uuid,text)','admin_set_office_status(uuid,text,text)',
    'admin_issue_office_invite(uuid,text,text)','admin_remove_office_member(uuid,text)','admin_list_offices()',
    'claim_office_invite(text)','member_post_listing(jsonb)','member_update_listing(uuid,jsonb)',
    'member_confirm_listing(uuid)','member_close_listing(uuid,text,text,text)','member_record_visit(uuid,jsonb)',
    'member_list_my_listings()','member_my_office_context()','report_member_listing(uuid,text,text)',
    'admin_pause_member_listing(uuid,text,text,timestamptz)','admin_resume_member_listing(uuid,text)',
    'admin_close_member_listing(uuid,text,text,text)','admin_record_operator_visit(uuid,jsonb)',
    'admin_member_listing_queue()','admin_list_member_listing_events(uuid)','pf_expire_member_listings()',
    'pf_registry_targets()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public.report_member_listing(uuid,text,text) to anon, authenticated;
grant execute on function
  public.admin_create_office(jsonb), public.admin_review_office_sanction(uuid,text),
  public.admin_set_office_status(uuid,text,text), public.admin_issue_office_invite(uuid,text,text),
  public.admin_remove_office_member(uuid,text), public.admin_list_offices(),
  public.claim_office_invite(text), public.member_post_listing(jsonb), public.member_update_listing(uuid,jsonb),
  public.member_confirm_listing(uuid), public.member_close_listing(uuid,text,text,text),
  public.member_record_visit(uuid,jsonb), public.member_list_my_listings(),
  public.member_my_office_context(),
  public.admin_pause_member_listing(uuid,text,text,timestamptz), public.admin_resume_member_listing(uuid,text),
  public.admin_close_member_listing(uuid,text,text,text), public.admin_record_operator_visit(uuid,jsonb),
  public.admin_member_listing_queue(), public.admin_list_member_listing_events(uuid)
  to authenticated;
grant execute on function public.admin_record_office_registry(uuid,text,text,text,date,date,text),
  public.pf_expire_member_listings() to authenticated, service_role;
grant execute on function public.pf_registry_targets() to service_role;

commit;
