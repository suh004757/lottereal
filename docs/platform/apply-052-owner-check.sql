-- 052: expiring, private owner-availability check links.
-- SQL Editor only. Apply once after 050; the switch is deliberately off.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.property_listings') is null
     or to_regclass('public.pf_listing_verifications') is null
     or to_regprocedure('public.pf_require_admin()') is null
     or to_regprocedure('public.admin_set_listing_closed(uuid,boolean)') is null
     or not exists (select from pg_catalog.pg_extension where extname = 'pgcrypto') then
    raise exception '052 prerequisite missing: listings, verifications, admin close RPC, or pgcrypto';
  end if;
  if not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.property_listings'::regclass and not attisdropped
       and attname in ('id','title','price','deposit','monthly_rent','property_type','closed_at','admin_deleted_at')
    having count(*) = 8
  ) then raise exception '052 property_listings shape is unsupported'; end if;
  if to_regclass('public.pf_owner_check_config') is not null
     or to_regclass('public.pf_owner_check_links') is not null
     or to_regclass('public.pf_owner_check_responses') is not null
     or to_regclass('public.pf_owner_confirmations') is not null
     or to_regprocedure('public.pf_owner_check_read(text)') is not null
     or to_regprocedure('public.pf_owner_check_answer(text,text,integer,integer)') is not null then
    raise exception '052 already or partially applied';
  end if;
end $$;
commit;

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_owner_check_config (
  singleton boolean primary key check (singleton),
  enabled boolean not null default false
);
insert into public.pf_owner_check_config(singleton) values (true);

create table public.pf_owner_check_links (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.property_listings(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  issued_by uuid not null,
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  sent_at timestamptz,
  cancelled_at timestamptz,
  response_count integer not null default 0 check (response_count between 0 and 3),
  reviewed_at timestamptz,
  reviewed_by uuid,
  review_action text check (review_action in ('ignore','apply_closed','apply_price')),
  check (expires_at > issued_at),
  check ((reviewed_at is null) = (reviewed_by is null)),
  check ((reviewed_at is null) = (review_action is null))
);
create unique index pf_owner_check_one_active_per_listing
  on public.pf_owner_check_links(listing_id) where cancelled_at is null;
create index pf_owner_check_links_tasks on public.pf_owner_check_links(reviewed_at, sent_at, issued_at);

create table public.pf_owner_check_responses (
  link_id uuid not null references public.pf_owner_check_links(id) on delete cascade,
  response_no integer not null check (response_no between 1 and 3),
  answer text not null check (answer in ('available','closed','price')),
  suggested_amount integer check (suggested_amount between 0 and 999999999),
  suggested_monthly integer check (suggested_monthly between 0 and 9999999),
  answered_at timestamptz not null default clock_timestamp(),
  primary key (link_id, response_no),
  check ((answer = 'price') = (suggested_amount is not null)),
  check (answer = 'price' or suggested_monthly is null)
);

-- Each available answer is an independent owner freshness event. A later negative
-- answer retracts only confirmations made through that same link, so rotating a
-- token or receiving another valid confirmation cannot erase unrelated freshness.
create table public.pf_owner_confirmations (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.property_listings(id) on delete cascade,
  link_id uuid not null,
  response_no integer not null,
  confirmed_at timestamptz not null,
  retracted_at timestamptz,
  unique(link_id, response_no),
  foreign key (link_id, response_no) references public.pf_owner_check_responses(link_id, response_no) on delete cascade
);
create index pf_owner_confirmations_latest
  on public.pf_owner_confirmations(listing_id, confirmed_at desc) where retracted_at is null;

alter table public.pf_owner_check_config enable row level security;
alter table public.pf_owner_check_links enable row level security;
alter table public.pf_owner_check_responses enable row level security;
alter table public.pf_owner_confirmations enable row level security;
alter table public.pf_owner_check_config force row level security;
alter table public.pf_owner_check_links force row level security;
alter table public.pf_owner_check_responses force row level security;
alter table public.pf_owner_confirmations force row level security;
revoke all on public.pf_owner_check_config, public.pf_owner_check_links,
  public.pf_owner_check_responses, public.pf_owner_confirmations
  from public, anon, authenticated, service_role;
revoke all on sequence public.pf_owner_confirmations_id_seq from public, anon, authenticated, service_role;

-- Fail closed unless the legacy public row has one unambiguous supported money
-- shape. If the canonical legal-display channel is active, require it to agree.
create function public.pf_owner_check_listing_payload(p_listing_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare p public.property_listings; v public.pf_listing_verifications; tx text; amount_i integer; monthly_i integer;
  legal_amount numeric; legal_monthly numeric;
begin
  select x.* into p from public.property_listings x where x.id = p_listing_id;
  if not found or p.closed_at is not null or p.admin_deleted_at is not null
     or p.title is null or btrim(p.title) = '' then return null; end if;
  tx := case p.property_type when '사옥 매매' then '매매' else p.property_type end;
  if tx is null or tx not in ('매매','전세','월세','단기임대') then return null; end if;
  if tx = '매매' then
    if p.price is null or p.price < 0 or p.price <> trunc(p.price)
       or p.deposit is not null or p.monthly_rent is not null then return null; end if;
    amount_i := p.price::integer;
  elsif tx = '전세' then
    -- Legacy 전세 stores the deposit in price; a second deposit value is ambiguous.
    if p.price is null or p.price < 0 or p.price <> trunc(p.price)
       or p.deposit is not null or p.monthly_rent is not null then return null; end if;
    amount_i := p.price::integer;
  elsif tx = '단기임대' then
    -- The public short-term listing displays a weekly rent from price.
    if p.price is null or p.price <= 0 or p.price <> trunc(p.price) or p.monthly_rent is not null
       or coalesce(p.deposit,0) < 0 or p.deposit <> trunc(p.deposit) then return null; end if;
    amount_i := coalesce(p.deposit,0)::integer;
    monthly_i := p.price::integer;
  else
    -- New rows use deposit + monthly_rent. Legacy rows use deposit + price.
    if p.deposit is null or p.deposit < 0 or p.deposit <> trunc(p.deposit)
       or coalesce(p.monthly_rent,p.price) is null
       or coalesce(p.monthly_rent,p.price) < 0
       or coalesce(p.monthly_rent,p.price) <> trunc(coalesce(p.monthly_rent,p.price))
       or (p.monthly_rent is not null and p.price is not null and p.monthly_rent <> p.price)
       then return null; end if;
    amount_i := p.deposit::integer;
    monthly_i := coalesce(p.monthly_rent,p.price)::integer;
  end if;
  if amount_i > 999999999 or monthly_i > 9999999 then return null; end if;

  select x.* into v from public.pf_listing_verifications x
    where x.listing_id = p_listing_id order by x.verified_at desc, x.id desc limit 1;
  if found and v.tier = 'withdrawn' then return null; end if;
  if found then
    if v.transaction_type is distinct from tx or jsonb_typeof(v.legal_display) is distinct from 'object' then return null; end if;
    begin
      legal_amount := case tx when '매매' then (v.legal_display->>'price')::numeric else (v.legal_display->>'deposit')::numeric end;
      -- The legal form keeps no weekly rent, so only the deposit is compared for short stays.
      legal_monthly := case tx when '월세' then (v.legal_display->>'rent')::numeric when '단기임대' then monthly_i end;
    exception when invalid_text_representation or numeric_value_out_of_range then return null;
    end;
    if legal_amount is distinct from amount_i or legal_monthly is distinct from monthly_i then return null; end if;
  end if;
  return jsonb_build_object('title',p.title,'transaction_type',tx,'amount',amount_i,'monthly',monthly_i);
exception when numeric_value_out_of_range then return null;
end;
$$;

create function public.pf_owner_check_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select enabled from public.pf_owner_check_config where singleton),false);
$$;

create function public.pf_owner_check_read(p_token text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare l public.pf_owner_check_links; payload jsonb; r public.pf_owner_check_responses;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not public.pf_owner_check_enabled() then return null; end if;
  select x.* into l from public.pf_owner_check_links x
   where x.token_hash = sha256(convert_to(p_token,'UTF8'))
     and x.cancelled_at is null and x.expires_at > statement_timestamp();
  if not found then return null; end if;
  payload := public.pf_owner_check_listing_payload(l.listing_id);
  if payload is null then return null; end if;
  select x.* into r from public.pf_owner_check_responses x
    where x.link_id = l.id order by x.response_no desc limit 1;
  return payload || jsonb_build_object(
    'answer',r.answer,'suggested_amount',r.suggested_amount,
    'suggested_monthly',r.suggested_monthly,'remaining',3-l.response_count);
end;
$$;

create function public.pf_owner_check_answer(p_token text,p_answer text,p_amount int,p_monthly int)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare l public.pf_owner_check_links; payload jsonb; response_no integer; stamp timestamptz := clock_timestamp(); tx text; listing uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not public.pf_owner_check_enabled() then return null; end if;
  select x.listing_id into listing from public.pf_owner_check_links x
   where x.token_hash = sha256(convert_to(p_token,'UTF8'));
  if not found then return null; end if;
  -- Every mutator locks the listing before its link row.
  perform 1 from public.property_listings where id = listing for share;
  select x.* into l from public.pf_owner_check_links x
   where x.token_hash = sha256(convert_to(p_token,'UTF8')) for update;
  if not found or l.cancelled_at is not null or l.expires_at <= stamp or l.response_count >= 3 then return null; end if;
  payload := public.pf_owner_check_listing_payload(l.listing_id);
  if payload is null then return null; end if;
  tx := payload->>'transaction_type';
  if p_answer is null or p_answer not in ('available','closed','price')
     or (p_answer <> 'price' and (p_amount is not null or p_monthly is not null))
     or (p_answer = 'price' and (p_amount is null or p_amount < 0 or p_amount > 999999999))
     or (p_answer = 'price' and tx in ('월세','단기임대') and (p_monthly is null or p_monthly < 0 or p_monthly > 9999999))
     or (p_answer = 'price' and tx not in ('월세','단기임대') and p_monthly is not null) then
    raise exception 'invalid owner answer' using errcode = '22023';
  end if;
  response_no := l.response_count + 1;
  insert into public.pf_owner_check_responses(link_id,response_no,answer,suggested_amount,suggested_monthly,answered_at)
    values (l.id,response_no,p_answer,case when p_answer='price' then p_amount end,
      case when p_answer='price' then p_monthly end,stamp);
  update public.pf_owner_check_links set response_count=response_no,
    reviewed_at=null,reviewed_by=null,review_action=null where id=l.id;
  if p_answer = 'available' then
    insert into public.pf_owner_confirmations(listing_id,link_id,response_no,confirmed_at)
      values (l.listing_id,l.id,response_no,stamp);
  else
    update public.pf_owner_confirmations set retracted_at=stamp
      where link_id=l.id and retracted_at is null;
  end if;
  return payload || jsonb_build_object('answer',p_answer,
    'suggested_amount',case when p_answer='price' then p_amount end,
    'suggested_monthly',case when p_answer='price' then p_monthly end,
    'remaining',3-response_no);
end;
$$;

create function public.pf_admin_owner_check_issue(p_listing_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); token text; link_id uuid; stamp timestamptz := clock_timestamp(); crypto_schema text;
begin
  if not public.pf_owner_check_enabled() then
    raise exception 'owner check unavailable' using errcode='55000';
  end if;
  if p_listing_id is null then raise exception 'listing required' using errcode='22023'; end if;
  perform 1 from public.property_listings where id=p_listing_id for update;
  if not found then raise no_data_found using message='listing not found'; end if;
  if public.pf_owner_check_listing_payload(p_listing_id) is null then
    raise exception 'listing is not safely owner-checkable' using errcode='22023'; end if;
  update public.pf_owner_check_links set cancelled_at=coalesce(cancelled_at,stamp)
    where listing_id=p_listing_id and cancelled_at is null;
  select n.nspname into strict crypto_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid=e.extnamespace where e.extname='pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(32),''hex'')',crypto_schema) into token;
  insert into public.pf_owner_check_links(listing_id,token_hash,issued_by,issued_at,expires_at)
    values (p_listing_id,sha256(convert_to(token,'UTF8')),actor,stamp,stamp+interval '14 days') returning id into link_id;
  return jsonb_build_object('token',token,'id',link_id);
end;
$$;

create function public.pf_admin_owner_check_cancel(p_listing_id uuid) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); changed integer;
begin
  perform 1 from public.property_listings where id=p_listing_id for update;
  if not found then raise no_data_found using message='listing not found'; end if;
  update public.pf_owner_check_links set cancelled_at=clock_timestamp()
    where listing_id=p_listing_id and cancelled_at is null;
  get diagnostics changed=row_count;
  return changed>0;
end;
$$;

create function public.pf_admin_owner_check_sent(p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); listing uuid; changed integer;
begin
  select listing_id into listing from public.pf_owner_check_links where id=p_id;
  if not found then return false; end if;
  perform 1 from public.property_listings where id=listing for update;
  update public.pf_owner_check_links set sent_at=coalesce(sent_at,clock_timestamp())
    where id=p_id and cancelled_at is null and expires_at>clock_timestamp();
  get diagnostics changed=row_count;
  return changed>0;
end;
$$;

create function public.pf_admin_owner_check_list() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return jsonb_build_object(
    'listings',coalesce((select jsonb_agg(jsonb_build_object(
      'listing_id',p.id,'owner_confirmed_at',(select max(c.confirmed_at) from public.pf_owner_confirmations c
        where c.listing_id=p.id and c.retracted_at is null),
      'active',exists(select from public.pf_owner_check_links l where l.listing_id=p.id
        and l.cancelled_at is null and l.expires_at>statement_timestamp())) order by p.id)
      from public.property_listings p),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',l.id,'listing_id',l.listing_id,'title',p.title,'answer',r.answer,
      'amount',r.suggested_amount,'monthly',r.suggested_monthly,
      'overdue',(r.answer is null), 'version',l.response_count) order by coalesce(r.answered_at,l.sent_at),l.id)
      from public.pf_owner_check_links l join public.property_listings p on p.id=l.listing_id
      left join public.pf_owner_check_responses r on r.link_id=l.id and r.response_no=l.response_count
      where l.reviewed_at is null and l.cancelled_at is null and p.closed_at is null and p.admin_deleted_at is null
      -- "available" is already recorded and needs no staff work.
      and (r.answer in ('closed','price') or (r.answer is null and l.sent_at+interval '3 days'<=statement_timestamp()))),'[]'::jsonb)
  );
end;
$$;

create function public.pf_admin_owner_check_review(p_id uuid,p_version int,p_action text) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); listing uuid; l public.pf_owner_check_links;
  r public.pf_owner_check_responses; payload jsonb;
begin
  if p_version is null or p_action is null or p_action not in ('ignore','apply_closed','apply_price') then
    raise exception 'invalid review' using errcode='22023'; end if;
  select listing_id into listing from public.pf_owner_check_links where id=p_id;
  if not found then return false; end if;
  perform 1 from public.property_listings where id=listing for update;
  select * into l from public.pf_owner_check_links where id=p_id for update;
  if not found or l.cancelled_at is not null or l.reviewed_at is not null or l.response_count<>p_version or p_version<0 then return false; end if;
  if p_version=0 and (p_action<>'ignore' or l.sent_at is null or l.sent_at+interval '3 days'>statement_timestamp()) then return false; end if;
  select x.* into r from public.pf_owner_check_responses x
    where x.link_id=p_id and x.response_no=p_version;
  if p_action='apply_closed' and r.answer is distinct from 'closed' then
    raise exception 'close review requires closed answer' using errcode='22023'; end if;
  if p_action='apply_price' then
    -- Price edits are saved through the existing listing editor first. Only
    -- acknowledge the exact suggestion after its public value is readable.
    payload := public.pf_owner_check_listing_payload(listing);
    if r.answer is distinct from 'price' or payload is null
      or (payload->>'amount')::int is distinct from r.suggested_amount
      or (payload->>'monthly')::int is distinct from r.suggested_monthly then return false; end if;
  end if;
  if p_action='apply_closed' then perform public.admin_set_listing_closed(listing,true); end if;
  update public.pf_owner_check_links set reviewed_at=clock_timestamp(),reviewed_by=actor,review_action=p_action where id=p_id;
  return true;
end;
$$;

create function public.pf_owner_check_revoke_listing() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op='DELETE' or new.closed_at is not null or new.admin_deleted_at is not null then
    update public.pf_owner_check_links set cancelled_at=coalesce(cancelled_at,clock_timestamp())
      where listing_id=old.id and cancelled_at is null;
  end if;
  return case when tg_op='DELETE' then old else new end;
end;
$$;
create trigger pf_owner_check_listing_revoke before update of closed_at,admin_deleted_at or delete
  on public.property_listings for each row execute function public.pf_owner_check_revoke_listing();

create function public.pf_owner_check_revoke_withdrawn() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.tier='withdrawn' then
    perform 1 from public.property_listings where id=new.listing_id for update;
    update public.pf_owner_check_links set cancelled_at=coalesce(cancelled_at,clock_timestamp())
      where listing_id=new.listing_id and cancelled_at is null;
  end if;
  return new;
end;
$$;
create trigger pf_owner_check_withdrawn_revoke after insert on public.pf_listing_verifications
  for each row execute function public.pf_owner_check_revoke_withdrawn();

revoke all on function public.pf_owner_check_listing_payload(uuid),public.pf_owner_check_revoke_listing(),
  public.pf_owner_check_revoke_withdrawn() from public,anon,authenticated,service_role;
revoke all on function public.pf_owner_check_enabled(),public.pf_owner_check_read(text),
  public.pf_owner_check_answer(text,text,int,int),public.pf_admin_owner_check_issue(uuid),
  public.pf_admin_owner_check_cancel(uuid),public.pf_admin_owner_check_sent(uuid),
  public.pf_admin_owner_check_list(),public.pf_admin_owner_check_review(uuid,int,text)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_owner_check_enabled(),public.pf_owner_check_read(text),
  public.pf_owner_check_answer(text,text,int,int) to anon,authenticated;
grant execute on function public.pf_admin_owner_check_issue(uuid),public.pf_admin_owner_check_cancel(uuid),
  public.pf_admin_owner_check_sent(uuid),public.pf_admin_owner_check_list(),
  public.pf_admin_owner_check_review(uuid,int,text) to authenticated;
commit;
