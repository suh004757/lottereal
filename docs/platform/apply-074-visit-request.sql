-- 074: run after 073, with the same migration role as 049/053. Default off.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.pf_public_listing_numbers') is null
     or to_regclass('public.pf_public_listing_verifications_h1') is null
     or to_regprocedure('public.pf_ad_sync_version()') is null
     or to_regprocedure('public.pf_phone_claim(jsonb)') is null
     or not exists(select from pg_extension where extname='pgcrypto') then
    raise exception '074 prerequisites missing';
  end if;
end $$;

create table if not exists public.pf_visit_config (
  singleton boolean primary key check(singleton), enabled boolean not null default false
);
insert into public.pf_visit_config(singleton) values(true) on conflict do nothing;
create table if not exists public.pf_visit_requests (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null, -- Retain the request even after a hard listing removal.
  created_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp(),
  revision integer not null default 0,
  listing_number text,
  dong text,
  transaction_type text not null check(transaction_type in ('매매','전세','월세','단기임대')),
  amount bigint,
  monthly bigint,
  preferred_days date[] not null,
  preferred_times text[] not null,
  phone text check(phone ~ '^0[0-9]{8,10}$'),
  privacy_version text not null check(privacy_version='visit-074-v1'),
  token_hash bytea unique check(octet_length(token_hash)=32),
  forgotten_at timestamptz,
  status text not null default 'new' check(status in ('new','confirmed','declined','cancelled')),
  agreed_day date,
  agreed_time text,
  reason text check(reason in ('traded','dates','owner')),
  check ((status='confirmed')=(agreed_day is not null and agreed_time is not null)),
  check ((status='declined')=(reason is not null)),
  check ((forgotten_at is null and phone is not null and token_hash is not null)
      or (forgotten_at is not null and phone is null and token_hash is null))
);
create index if not exists pf_visit_requests_phone_time on public.pf_visit_requests(phone,created_at desc);
create index if not exists pf_visit_requests_time on public.pf_visit_requests(created_at desc,id) where forgotten_at is null;
create index if not exists pf_visit_requests_retention on public.pf_visit_requests(changed_at) where forgotten_at is null;
create index if not exists pf_visit_requests_queue on public.pf_visit_requests(status,agreed_day,created_at desc);
create table if not exists public.pf_visit_audit (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.pf_visit_requests(id) on delete cascade,
  event text not null,
  by_staff boolean not null default false,
  event_at timestamptz not null default clock_timestamp(),
  details jsonb not null default '{}'::jsonb
);
alter table public.pf_visit_requests enable row level security;
alter table public.pf_visit_config enable row level security;
alter table public.pf_visit_audit enable row level security;
revoke all on public.pf_visit_requests,public.pf_visit_config,public.pf_visit_audit from public,anon,authenticated,service_role;

create or replace function public.pf_visit_enabled() returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce((select enabled from public.pf_visit_config where singleton),false);
$$;

create or replace function public.pf_visit_offer(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('transaction_type',v.transaction_type,
    'dong',substring(v.legal_display->>'location' from '(?<![가-힣])[가-힣]+[0-9]{0,2}동(?![가-힣])'),
    'listing_number',n.listing_number,
    'amount',case v.transaction_type when '매매' then v.legal_display->>'price'
      when '전세' then coalesce(v.legal_display->>'deposit',v.legal_display->>'price') else v.legal_display->>'deposit' end,
    'monthly',v.legal_display->'rent')
  from public.property_listings p join public.pf_public_listing_verifications_h1 v on p.id=v.listing_id
    left join public.pf_public_listing_numbers n on n.listing_id=p.id
  where p.id=p_id and p.closed_at is null and p.admin_deleted_at is null
    and v.tier in ('owner_listed','site_visit','tenant_listed','ad_unconfirmed')
    and public.pf_imported_ad_public_visible(p_id)
  limit 1;
$$;

create or replace function public.pf_visit_validate(p_days date[],p_times text[],p_stamp timestamptz) returns void
language plpgsql immutable set search_path=pg_catalog,public as $$
declare today date := (p_stamp at time zone 'Asia/Seoul')::date;
begin
  if p_days is null or p_times is null or array_ndims(p_days) is distinct from 1 or array_ndims(p_times) is distinct from 1
     or cardinality(p_days) not between 1 and 3 or cardinality(p_times) not between 1 and 3
     or (select count(distinct d) from unnest(p_days) d where d between today+1 and today+14) <> cardinality(p_days)
     or (select count(distinct t) from unnest(p_times) t where t in ('morning','afternoon','evening')) <> cardinality(p_times)
  then raise exception 'invalid visit choices' using errcode='22023'; end if;
end $$;

create or replace function public.pf_visit_watch() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz;
begin
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp=greatest(clock_timestamp(),last_stamp+interval '1 microsecond')
   where singleton returning last_stamp into strict stamp;
  -- No source ID: 054 claims this as a count only, with no lookup or data in the alert.
  insert into public.pf_request_watch_events(event_kind,event_at,source_id) values('visit_request',stamp,null);
  return new;
end $$;

alter table public.pf_request_watch_events drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events add constraint pf_request_watch_events_event_kind_check
  check(event_kind in ('listing_request','member_withdrawal','site_inquiry','seek_request','visit_request'));
drop trigger if exists pf_visit_watch on public.pf_visit_requests;
create trigger pf_visit_watch after insert on public.pf_visit_requests for each row execute function public.pf_visit_watch();

-- Use elapsed 30 days so session time zones do not change the expiration boundary.
create or replace function public.pf_visit_cutoff(p_stamp timestamptz) returns timestamptz
language sql immutable strict set search_path=pg_catalog as $$
  select p_stamp - interval '720 hours';
$$;

create or replace function public.pf_visit_forget(p_commit boolean default false) returns bigint
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz := clock_timestamp(); affected bigint;
begin
  if p_commit is not true then
    return (select count(*) from public.pf_visit_requests where forgotten_at is null
      and changed_at<=public.pf_visit_cutoff(stamp));
  end if;
  update public.pf_visit_requests set phone=null,token_hash=null,forgotten_at=stamp
    where forgotten_at is null and changed_at<=public.pf_visit_cutoff(stamp);
  get diagnostics affected=row_count;
  return affected;
end $$;

create or replace function public.pf_submit_visit_with_status(p_listing_id uuid,p_days date[],p_times text[],
  p_phone text,p_privacy_version text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz; offer jsonb; token text; crypto_schema text; target uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'visit unavailable' using errcode='55000'; end if;
  perform pg_advisory_xact_lock(33034,74);
  if not coalesce((select enabled from public.pf_visit_config where singleton for share),false) then
    raise exception 'visit unavailable' using errcode='55000'; end if;
  stamp := clock_timestamp();
  perform public.pf_visit_validate(p_days,p_times,stamp);
  if p_privacy_version is distinct from 'visit-074-v1' or p_phone is null or p_phone !~ '^0[0-9]{8,10}$' then
    raise exception 'invalid visit submission' using errcode='22023'; end if;
  perform 1 from public.property_listings where id=p_listing_id and closed_at is null and admin_deleted_at is null for share;
  if not found then raise exception 'visit unavailable' using errcode='55000'; end if;
  offer := public.pf_visit_offer(p_listing_id);
  if offer is null then raise exception 'visit unavailable' using errcode='55000'; end if;
  if exists(select from public.pf_visit_requests r where r.listing_id=p_listing_id and r.phone=p_phone
    and r.forgotten_at is null and r.changed_at>public.pf_visit_cutoff(stamp) and
    ((r.status='new' and exists(select from unnest(r.preferred_days) d where d >= (stamp at time zone 'Asia/Seoul')::date))
     or (r.status='confirmed' and r.agreed_day >= (stamp at time zone 'Asia/Seoul')::date)))
  then return jsonb_build_object('token',null); end if;
  if (select count(*) from public.pf_visit_requests where phone=p_phone and created_at>=stamp-interval '24 hours')>=3 or
     (select count(*) from public.pf_visit_requests where created_at>=stamp-interval '1 hour')>=30 then
    raise exception 'visit limit reached' using errcode='P0001'; end if;
  select n.nspname into strict crypto_schema from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(32),''hex'')',crypto_schema) into token;
  insert into public.pf_visit_requests(listing_id,created_at,changed_at,listing_number,dong,transaction_type,amount,monthly,
    preferred_days,preferred_times,phone,privacy_version,token_hash)
  values(p_listing_id,stamp,stamp,offer->>'listing_number',offer->>'dong',offer->>'transaction_type',
    (offer->>'amount')::bigint,(offer->>'monthly')::bigint,array(select d from unnest(p_days) d order by d),p_times,
    p_phone,p_privacy_version,sha256(convert_to(token,'UTF8'))) returning id into target;
  insert into public.pf_visit_audit(request_id,event,details) values(target,'submitted',jsonb_build_object('days',p_days,'times',p_times));
  return jsonb_build_object('token',token);
end $$;

create or replace function public.pf_visit_status_read(p_token text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r public.pf_visit_requests; today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not public.pf_visit_enabled() then return null; end if;
  select * into r from public.pf_visit_requests where token_hash=sha256(convert_to(p_token,'UTF8'))
    and forgotten_at is null and changed_at>public.pf_visit_cutoff(statement_timestamp());
  if not found then return null; end if;
  return jsonb_build_object('kind','visit','status',r.status,'listing_id',r.listing_id,'listing_number',r.listing_number,
    'dong',r.dong,'transaction_type',r.transaction_type,'amount',r.amount,'monthly',r.monthly,'revision',r.revision,
    'available',public.pf_visit_offer(r.listing_id) is not null,'reason',r.reason,'agreed_day',r.agreed_day,
    'agreed_time',r.agreed_time,'passed',coalesce(r.agreed_day<today,false),'days',r.preferred_days,'times',r.preferred_times);
end $$;

create or replace function public.pf_visit_status_change(p_token text,p_revision integer,p_action text,p_days date[],p_times text[]) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.pf_visit_requests; stamp timestamptz; today date;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  if public.pf_visit_status_read(p_token) is null then return null; end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'visit unavailable' using errcode='55000'; end if;
  perform pg_advisory_xact_lock(33034,74);
  if not coalesce((select enabled from public.pf_visit_config where singleton for share),false) then return null; end if;
  select * into r from public.pf_visit_requests where token_hash=sha256(convert_to(p_token,'UTF8')) for update;
  if not found or public.pf_visit_status_read(p_token) is null then return null; end if;
  stamp := clock_timestamp(); today := (stamp at time zone 'Asia/Seoul')::date;
  if r.changed_at<=public.pf_visit_cutoff(stamp) then return null; end if;
  if r.revision is distinct from p_revision or r.status='cancelled' or r.agreed_day<today then
    raise exception 'visit changed' using errcode='40001'; end if;
  if p_action='cancel' then
    update public.pf_visit_requests set status='cancelled',reason=null,agreed_day=null,agreed_time=null,
      changed_at=stamp,revision=revision+1 where id=r.id;
    insert into public.pf_visit_audit(request_id,event) values(r.id,'cancelled');
  elsif p_action='reschedule' then
    if r.reason='traded' or public.pf_visit_offer(r.listing_id) is null or exists (
      select from public.pf_visit_requests other where other.id<>r.id and other.listing_id=r.listing_id and other.phone=r.phone
       and other.forgotten_at is null and other.changed_at>public.pf_visit_cutoff(stamp)
       and ((other.status='new' and exists(select from unnest(other.preferred_days) d where d>=today))
         or (other.status='confirmed' and other.agreed_day>=today))) then
      raise exception 'visit unavailable' using errcode='55000'; end if;
    perform public.pf_visit_validate(p_days,p_times,stamp);
    update public.pf_visit_requests set status='new',reason=null,agreed_day=null,agreed_time=null,
      preferred_days=array(select d from unnest(p_days) d order by d),preferred_times=p_times,changed_at=stamp,revision=revision+1 where id=r.id;
    insert into public.pf_visit_audit(request_id,event,details) values(r.id,'rescheduled',jsonb_build_object('days',p_days,'times',p_times));
  else raise exception 'invalid visit action' using errcode='22023'; end if;
  return public.pf_visit_status_read(p_token);
end $$;

create or replace function public.pf_admin_list_visits(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  perform public.pf_require_admin();
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id) from (
    select id,listing_id,listing_number,dong,transaction_type,amount,monthly,preferred_days,preferred_times,phone,
      status,agreed_day,agreed_time,reason,revision,created_at
    from public.pf_visit_requests where forgotten_at is null and changed_at>public.pf_visit_cutoff(statement_timestamp())
    order by created_at desc,id limit 50 offset greatest(p_offset,0)) r),'[]'::jsonb);
end $$;

create or replace function public.pf_admin_visit_today() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  perform public.pf_require_admin();
  return (select jsonb_build_array(count(*) filter(where status='new' and exists(select from unnest(preferred_days) d where d>=today)),
    count(*) filter(where status='confirmed' and agreed_day=today)) from public.pf_visit_requests
    where forgotten_at is null and changed_at>public.pf_visit_cutoff(statement_timestamp()) and status in ('new','confirmed'));
end $$;

create or replace function public.pf_admin_update_visit(p_id uuid,p_revision integer,p_day date,p_time text,p_reason text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.pf_visit_requests; stamp timestamptz; today date; next_status text;
begin
  perform public.pf_require_admin();
  select * into r from public.pf_visit_requests where id=p_id for update;
  stamp := clock_timestamp();
  today := (stamp at time zone 'Asia/Seoul')::date;
  if not found or r.forgotten_at is not null or r.changed_at<=public.pf_visit_cutoff(stamp) or r.revision is distinct from p_revision
    or r.status not in ('new','confirmed') or (r.status='confirmed' and r.agreed_day<today) then
    raise exception 'visit changed' using errcode='40001'; end if;
  if p_reason in ('traded','dates','owner') and p_day is null and p_time is null then
    next_status := 'declined';
  elsif r.status='new' and p_reason is null and p_day >= today and p_day=any(r.preferred_days)
    and p_time=any(r.preferred_times) then
    perform 1 from public.property_listings where id=r.listing_id and closed_at is null and admin_deleted_at is null for share;
    if not found or public.pf_visit_offer(r.listing_id) is null then
      raise exception 'visit unavailable' using errcode='55000'; end if;
    next_status := 'confirmed';
  else raise exception 'invalid visit decision' using errcode='22023'; end if;
  update public.pf_visit_requests set status=next_status,agreed_day=p_day,agreed_time=p_time,reason=p_reason,
    changed_at=stamp,revision=revision+1 where id=r.id;
  insert into public.pf_visit_audit(request_id,event,by_staff,details)
    values(r.id,next_status,true,jsonb_strip_nulls(jsonb_build_object('day',p_day,'time',p_time,'reason',p_reason,
      'previous_day',r.agreed_day,'previous_time',r.agreed_time)));
  return true;
end $$;

revoke all on function public.pf_visit_enabled(),public.pf_visit_offer(uuid),public.pf_visit_validate(date[],text[],timestamptz),
  public.pf_visit_cutoff(timestamptz),public.pf_visit_forget(boolean),
  public.pf_visit_watch(),public.pf_submit_visit_with_status(uuid,date[],text[],text,text),public.pf_visit_status_read(text),
  public.pf_visit_status_change(text,integer,text,date[],text[]),public.pf_admin_list_visits(integer),public.pf_admin_visit_today(),
  public.pf_admin_update_visit(uuid,integer,date,text,text) from public,anon,authenticated,service_role;
grant execute on function public.pf_visit_forget(boolean) to service_role;
grant execute on function public.pf_visit_enabled(),public.pf_submit_visit_with_status(uuid,date[],text[],text,text),
  public.pf_visit_status_read(text),public.pf_visit_status_change(text,integer,text,date[],text[]) to anon,authenticated;
grant execute on function public.pf_admin_list_visits(integer),public.pf_admin_visit_today(),
  public.pf_admin_update_visit(uuid,integer,date,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
