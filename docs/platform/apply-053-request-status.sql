-- 053: private request-status links for seekers and listing owners.
-- Apply once after 052. The public switch is deliberately off.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_seek_requests') is null
     or to_regclass('public.pf_listing_requests') is null
     or to_regclass('public.pf_match_intro_states') is null
     or to_regclass('public.pf_request_watch_events') is null
     or to_regprocedure('public.pf_submit_seek(text,text[],integer,integer,text,text,text[],text,text,text,text)') is null
     or to_regprocedure('public.pf_require_admin()') is null
     or not exists (select from pg_catalog.pg_extension where extname = 'pgcrypto') then
    raise exception '053 prerequisite missing: apply 049, 051, and 052 first';
  end if;
  if not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.pf_seek_requests'::regclass and not attisdropped
       and attname in ('id','created_at','transaction_type','places','budget_manwon','monthly_rent_manwon','phone','name','status','approved_at','removed_at')
    having count(*) = 11
  ) or not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.pf_listing_requests'::regclass and not attisdropped
       and attname in ('id','created_at','updated_at','transaction_type','district','price_manwon','deposit_manwon','monthly_rent_manwon','owner_name','owner_phone','description','status','published_listing_id')
    having count(*) = 13
  ) then raise exception '053 request shape is unsupported'; end if;
  if to_regclass('public.pf_request_status_config') is not null
     or to_regclass('public.pf_request_status_links') is not null
     or to_regprocedure('public.pf_request_status_read(text)') is not null
     or to_regprocedure('public.pf_request_status_set_ended(text,boolean)') is not null then
    raise exception '053 already or partially applied';
  end if;
end $$;
commit;

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.pf_request_status_config (
  singleton boolean primary key check (singleton),
  enabled boolean not null default false
);
insert into public.pf_request_status_config(singleton) values (true);

alter table public.pf_seek_requests
  add column ended_by_self boolean not null default false,
  add column status_before_self_end text check (status_before_self_end in ('new','contacted','searching'));

create table public.pf_request_status_links (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('seek','owner')),
  seek_id uuid references public.pf_seek_requests(id) on delete cascade,
  owner_id uuid references public.pf_listing_requests(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  issued_by uuid,
  issued_at timestamptz not null default clock_timestamp(),

  owner_expires_at timestamptz,
  cancelled_at timestamptz,
  check ((kind = 'seek' and seek_id is not null and owner_id is null and owner_expires_at is null)
      or (kind = 'owner' and owner_id is not null and seek_id is null and owner_expires_at is not null)),
  check (owner_expires_at is null or owner_expires_at > issued_at)
);
create unique index pf_request_status_one_live_seek
  on public.pf_request_status_links(seek_id) where cancelled_at is null and seek_id is not null;
create unique index pf_request_status_one_live_owner
  on public.pf_request_status_links(owner_id) where cancelled_at is null and owner_id is not null;


alter table public.pf_request_status_config enable row level security;
alter table public.pf_request_status_links enable row level security;
alter table public.pf_request_status_config force row level security;
alter table public.pf_request_status_links force row level security;
revoke all on public.pf_request_status_config, public.pf_request_status_links
  from public, anon, authenticated, service_role;

create function public.pf_request_status_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select enabled from public.pf_request_status_config where singleton),false);
$$;

-- Internal issuer. The plaintext exists only in this stack frame and the return
-- value; only its SHA-256 digest is retained. Owner links never outlive the
-- intake's original 30-day disclosure window.
create function public.pf_request_status_issue_internal(p_kind text,p_id uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare token text; crypto_schema text; stamp timestamptz := clock_timestamp(); created timestamptz; owner_limit timestamptz;
begin
  if p_kind is null or p_kind not in ('seek','owner') or p_id is null then
    raise exception 'invalid request-status target' using errcode='22023';
  end if;
  if not public.pf_request_status_enabled() then
    raise exception 'request status unavailable' using errcode='55000';
  end if;
  if p_kind='seek' then
    perform 1 from public.pf_seek_requests where id=p_id for update;
    if not found then raise no_data_found using message='seek not found'; end if;
    update public.pf_request_status_links set cancelled_at=coalesce(cancelled_at,stamp)
      where seek_id=p_id and cancelled_at is null;
  else
    select created_at into created from public.pf_listing_requests
      where id=p_id and source='platform-request' and owner_phone is not null for update;
    if not found then raise no_data_found using message='active owner request not found'; end if;
    owner_limit := created + interval '30 days';
    if owner_limit <= stamp then
      raise exception 'owner status disclosure expired' using errcode='55000';
    end if;
    update public.pf_request_status_links set cancelled_at=coalesce(cancelled_at,stamp)
      where owner_id=p_id and cancelled_at is null;
  end if;
  select n.nspname into strict crypto_schema from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid=e.extnamespace where e.extname='pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(32),''hex'')',crypto_schema) into token;
  insert into public.pf_request_status_links(kind,seek_id,owner_id,token_hash,issued_by,issued_at,owner_expires_at)
    values (p_kind,case when p_kind='seek' then p_id end,case when p_kind='owner' then p_id end,
      sha256(convert_to(token,'UTF8')),p_actor,stamp,owner_limit);
  return jsonb_build_object('token',token);
end;
$$;

create function public.pf_submit_seek_with_status(p_transaction_type text, p_places text[], p_budget_manwon int,
  p_monthly_rent_manwon int, p_rooms text, p_move_in text, p_needs text[], p_phone text, p_name text,
  p_privacy_version text, p_publication_version text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid; started timestamptz; result jsonb := jsonb_build_object('token',null);
begin
  -- The established submitter remains the single authority for validation,
  -- normalization, duplicate suppression, and limits, and is called exactly once.
  perform pg_advisory_xact_lock(33034,49);
  started := clock_timestamp();
  perform public.pf_submit_seek(p_transaction_type,p_places,p_budget_manwon,p_monthly_rent_manwon,
    p_rooms,p_move_in,p_needs,p_phone,p_name,p_privacy_version,p_publication_version);
  begin
  select r.id into target from public.pf_seek_requests r
   where r.phone=p_phone
     and r.transaction_type=p_transaction_type
     and r.places=(select array_agg(x order by x) from unnest(p_places) x)
     and r.budget_manwon=p_budget_manwon
     and r.monthly_rent_manwon is not distinct from p_monthly_rent_manwon
     and r.rooms=p_rooms and r.move_in=p_move_in
     and r.needs=(select coalesce(array_agg(x order by x),'{}') from unnest(p_needs) x)
     and r.name is not distinct from nullif(btrim(p_name),'')
     and r.publication_consent_version is not distinct from p_publication_version
     and r.created_at >= started
   order by r.created_at desc,r.id limit 1;
  if target is not null then
    result := public.pf_request_status_issue_internal('seek',target,null);
  end if;
  exception when others then result := jsonb_build_object('token',null); end;
  return result;
end;
$$;

create function public.pf_submit_listing_request_with_status(
  p_transaction_type text,p_property_type text,p_address_text text,p_district text,
  p_price_manwon bigint,p_deposit_manwon bigint,p_monthly_rent_manwon bigint,
  p_available_from date,p_area_m2 numeric,p_description text,p_owner_name text,p_owner_phone text,
  p_owner_role text,p_privacy_consent boolean,p_brokerage_consent boolean,p_seek_public_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid; result jsonb := jsonb_build_object('token',null);
begin
  -- This is the existing anonymous INSERT path, performed once and without a
  -- client-visible RETURNING row. Token issuance is deliberately best effort.
  if not has_column_privilege('anon','public.pf_listing_requests','transaction_type','INSERT') then
    raise insufficient_privilege using message='request submission unavailable';
  end if;
  insert into public.pf_listing_requests(transaction_type,property_type,address_text,district,
    price_manwon,deposit_manwon,monthly_rent_manwon,available_from,area_m2,description,
    owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent,seek_public_id)
  values (p_transaction_type,p_property_type,p_address_text,p_district,p_price_manwon,
    p_deposit_manwon,p_monthly_rent_manwon,p_available_from,p_area_m2,p_description,
    p_owner_name,p_owner_phone,p_owner_role,p_privacy_consent,p_brokerage_consent,p_seek_public_id)
  returning id into target;
  begin result := public.pf_request_status_issue_internal('owner',target,null);
  exception when others then result := jsonb_build_object('token',null); end;
  return result;
end;
$$;

create function public.pf_admin_request_status_issue(p_kind text,p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  return public.pf_request_status_issue_internal(p_kind,p_id,actor);
end;
$$;

create function public.pf_admin_request_status_cancel(p_kind text,p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); changed integer;
begin
  if p_kind is null or p_kind not in ('seek','owner') or p_id is null then
    raise exception 'invalid request-status target' using errcode='22023'; end if;
  if p_kind='seek' then
    perform 1 from public.pf_seek_requests where id=p_id for update;
    if not found then raise no_data_found using message='seek not found'; end if;
    update public.pf_request_status_links set cancelled_at=clock_timestamp()
      where seek_id=p_id and cancelled_at is null;
  else
    perform 1 from public.pf_listing_requests where id=p_id for update;
    if not found then raise no_data_found using message='owner request not found'; end if;
    update public.pf_request_status_links set cancelled_at=clock_timestamp()
      where owner_id=p_id and cancelled_at is null;
  end if;
  get diagnostics changed=row_count;
  return changed>0;
end;
$$;

-- Where a visitor can open the listing now: one site at a time, or nowhere.
create function public.pf_request_status_listing_site(p_id uuid) returns text
language sql stable security definer set search_path = pg_catalog, public as $$
  select case when exists (select from public.pf_public_listing_verifications_h1 v where v.listing_id=p.id)
    then 'jamsilsari' else 'lotte' end
    from public.property_listings p where p.id=p_id and p.closed_at is null and p.admin_deleted_at is null;
$$;

create function public.pf_request_status_payload(p_kind text,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare result jsonb;
begin
  if p_kind='seek' then
    select jsonb_build_object(
      'kind','seek','transaction_type',r.transaction_type,'places',to_jsonb(r.places),
      'amount',r.budget_manwon,'monthly',r.monthly_rent_manwon,'status',r.status,
      'history',coalesce((select jsonb_agg(jsonb_build_object('status',h.status,
        'date',to_char(h.event_at at time zone 'Asia/Seoul','YYYY-MM-DD')) order by h.event_at,h.ord)
        from (select 'new'::text status,r.created_at event_at,0 ord
              union all select a.event,a.event_at,1 from public.pf_seek_audit a
                where a.request_id=r.id and a.event in ('new','contacted','searching','done')) h),'[]'::jsonb),
      'listings',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'site',public.pf_request_status_listing_site(p.id)) order by s.changed_at,p.id)
        from public.pf_match_intro_states s
        join public.property_listings p on p.id=s.target_id
        where not r.ended_by_self and s.seek_id=r.id and s.source='listing' and s.decision='introduce' and s.outcome is distinct from 'mismatch'
          and public.pf_request_status_listing_site(p.id) is not null),'[]'::jsonb),
      'ended_by_self',r.ended_by_self)
      into result from public.pf_seek_requests r where r.id=p_id;
  elsif p_kind='owner' then
    select jsonb_build_object(
      'kind','owner','transaction_type',r.transaction_type,
      'places',case when btrim(r.district) in ('잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동','장지동','위례동','오금동','오륜동','마천동','거여동','풍납동')
        then jsonb_build_array(btrim(r.district)) else '[]'::jsonb end,
      'amount',case r.transaction_type when '매매' then r.price_manwon else r.deposit_manwon end,
      'monthly',case when r.transaction_type in ('월세','단기임대') then r.monthly_rent_manwon end,
      'status',r.status,
      'history',coalesce((select jsonb_agg(jsonb_build_object('status',h.status,
        'date',to_char(h.event_at at time zone 'Asia/Seoul','YYYY-MM-DD')) order by h.event_at,h.ord)
        from (select 'new'::text status,r.created_at event_at,0 ord
              union all select a.new_status,a.created_at,1 from public.pf_request_audit a
                where a.request_id=r.id and a.action='request_status') h),'[]'::jsonb),
      'listings',coalesce((select jsonb_build_array(jsonb_build_object('id',p.id,'title',p.title,'site',public.pf_request_status_listing_site(p.id)))
        from public.property_listings p where r.status='published' and p.id=r.published_listing_id
          and public.pf_request_status_listing_site(p.id) is not null),'[]'::jsonb),'ended_by_self',false)
      into result from public.pf_listing_requests r where r.id=p_id and r.owner_phone is not null
        and (r.terminal_at is null or r.terminal_at > statement_timestamp() - interval '120 hours');
  end if;
  return result;
end;
$$;

create function public.pf_request_status_read(p_token text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare l public.pf_request_status_links; stamp timestamptz := statement_timestamp();
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not public.pf_request_status_enabled() then return null; end if;
  select x.* into l from public.pf_request_status_links x
   where x.token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found or l.cancelled_at is not null
     or (l.kind='owner' and l.owner_expires_at<=stamp) then return null; end if;
  if l.kind='seek' and not exists (select from public.pf_seek_requests r where r.id=l.seek_id
    and greatest(r.created_at,(select max(a.event_at) from public.pf_seek_audit a
      where a.request_id=r.id and a.event in ('new','contacted','searching','done')))>stamp-interval '180 days')
  then return null; end if;
  return public.pf_request_status_payload(l.kind,coalesce(l.seek_id,l.owner_id));
end;
$$;

create function public.pf_request_status_set_ended(p_token text,p_ended boolean) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare l public.pf_request_status_links; stamp timestamptz; r public.pf_seek_requests; self_removed boolean;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_ended is null
     or not public.pf_request_status_enabled() then return null; end if;
  select x.* into l from public.pf_request_status_links x
   where x.token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found or l.kind<>'seek' or l.cancelled_at is not null then return null; end if;
  -- Match administrative writers: lock the request before its credential row.
  select * into r from public.pf_seek_requests where id=l.seek_id for update;
  if not found then return null; end if;
  select x.* into l from public.pf_request_status_links x
   where x.token_hash=sha256(convert_to(p_token,'UTF8')) for update;
  if not found or l.cancelled_at is not null or l.seek_id is distinct from r.id
    or public.pf_request_status_read(p_token) is null then return null; end if;
  stamp := clock_timestamp();
  if p_ended and r.status<>'done' then
    update public.pf_seek_requests set ended_by_self=true,status_before_self_end=r.status,status='done',
      removed_at=case when publication_consent_version is not null then coalesce(removed_at,stamp) end where id=r.id;
    insert into public.pf_seek_audit(request_id,event,event_at) values (r.id,'done',stamp);
  elsif not p_ended and r.ended_by_self and r.status_before_self_end is not null then
    -- Undo only this withdrawal of the public post, and send it back to staff approval.
    self_removed := exists (select from public.pf_seek_audit a where a.request_id=r.id
      and a.event='done' and a.actor is null and a.event_at=r.removed_at);
    update public.pf_seek_requests set ended_by_self=false,status_before_self_end=null,status=r.status_before_self_end,
      approved_at=case when not self_removed then approved_at end,
      removed_at=case when not self_removed then removed_at end where id=r.id;
    insert into public.pf_seek_audit(request_id,event,event_at) values (r.id,r.status_before_self_end,stamp);
  end if;
  return public.pf_request_status_payload('seek',r.id);
end;
$$;

-- Do not allow a stale admin page to reintroduce a self-ended request.
create function public.pf_request_status_guard_match() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if exists (select from public.pf_seek_requests where id=new.seek_id and ended_by_self) then
    raise exception 'self-ended seek cannot be matched' using errcode='23514';
  end if;

  return new;
end;
$$;
create trigger pf_request_status_match_guard before insert or update on public.pf_match_intro_states
  for each row execute function public.pf_request_status_guard_match();

-- A staff reopening supersedes the self-end marker, not the publication decision.
create function public.pf_request_status_staff_reopen() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.status<>'done' then
    new.ended_by_self := false;
    new.status_before_self_end := null;
  end if;
  return new;
end;
$$;
create trigger pf_request_status_staff_reopen before update of status on public.pf_seek_requests
  for each row execute function public.pf_request_status_staff_reopen();

revoke all on function public.pf_request_status_issue_internal(text,uuid,uuid),
  public.pf_request_status_listing_site(uuid),public.pf_request_status_payload(text,uuid),
  public.pf_request_status_guard_match(),public.pf_request_status_staff_reopen()
  from public,anon,authenticated,service_role;
revoke all on function public.pf_request_status_enabled(),
  public.pf_submit_seek_with_status(text,text[],int,int,text,text,text[],text,text,text,text),
  public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid),
  public.pf_admin_request_status_issue(text,uuid),public.pf_admin_request_status_cancel(text,uuid),
  public.pf_request_status_read(text),public.pf_request_status_set_ended(text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_request_status_enabled(),
  public.pf_submit_seek_with_status(text,text[],int,int,text,text,text[],text,text,text,text),
  public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid),
  public.pf_request_status_read(text),public.pf_request_status_set_ended(text,boolean)
  to anon,authenticated;
grant execute on function public.pf_admin_request_status_issue(text,uuid),
  public.pf_admin_request_status_cancel(text,uuid) to authenticated;
commit;
