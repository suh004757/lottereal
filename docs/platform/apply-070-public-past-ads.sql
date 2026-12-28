-- 070: publish recent coarse Zigbang advertisement history without implying a sale.
-- Visibility is an overlay: 069 judgments remain untouched and survive rollback.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.pf_deal_groups') is null
     or to_regclass('public.pf_deal_candidates') is null
     or to_regclass('public.property_listings') is null
     or to_regclass('public.pf_imported_listings') is null
     or to_regprocedure('public.pf_require_admin()') is null
     or to_regprocedure('public.pf_public_brokered_homes()') is null then
    raise exception '070 prerequisite missing';
  end if;
  if not exists (select from pg_attribute where attrelid='public.property_listings'::regclass
      and attname='closed_at' and not attisdropped)
     or not exists (select from pg_attribute where attrelid='public.property_listings'::regclass
      and attname='admin_deleted_at' and not attisdropped)
     or not exists (select from pg_attribute where attrelid='public.pf_imported_listings'::regclass
      and attname in ('facts','status') and not attisdropped having count(*)=2) then
    raise exception '070 prerequisite shape differs';
  end if;
end $$;

create table if not exists public.pf_past_ad_visibility (
  group_id uuid primary key references public.pf_deal_groups(id),
  hidden boolean not null,
  revision uuid not null default gen_random_uuid(),
  changed_by uuid not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.pf_past_ad_visibility enable row level security;
alter table public.pf_past_ad_visibility force row level security;
revoke all on table public.pf_past_ad_visibility from public,anon,authenticated,service_role;

do $$ begin
  if not exists (select from pg_attribute where attrelid='public.pf_past_ad_visibility'::regclass
      and attname in ('group_id','hidden','revision','changed_by','changed_at') and not attisdropped having count(*)=5) then
    raise exception '070 retained visibility shape differs';
  end if;
end $$;

-- Accept only an unambiguous Seoul Songpa parcel address. A current listing on the same
-- parcel hides its history whatever the deal type is called. Also reject a candidate if
-- active inventory in the same dong has the same type and an unreadable lot.
-- Inventory naming no Songpa dong cannot match, so it must not hide every advertisement.
create or replace function public.pf_past_ad_address_key(value text) returns text[]
language sql immutable set search_path=pg_catalog as $$
  select case when parts is null then null else array[
    parts[1],(case when parts[2] is null then '' else '산' end)||parts[3]::integer::text||
      case when parts[4] is null then '' else '-'||parts[4]::integer::text end]
  end
  from (select regexp_match(normalize(btrim(value),NFKC),
    '^(?:(?:서울특별시|서울)[[:space:]]+)?(?:송파구[[:space:]]+)?(잠실동|신천동|삼전동|석촌동|송파동|방이동|가락동|문정동|장지동|위례동|오금동|오륜동|마천동|거여동|풍납동)[[:space:]]+(산[[:space:]]*)?([0-9]{1,4})(?:[[:space:]]*-[[:space:]]*([0-9]{1,4}))?(?:[[:space:]]*번지)?(?:[[:space:]]+[0-9A-Za-z가-힣]+동)?$') parts) parsed
$$;
revoke all on function public.pf_past_ad_address_key(text) from public,anon,authenticated,service_role;

create or replace function public.pf_past_ad_visibility_version(p_group_id uuid) returns text
language sql stable security definer set search_path=pg_catalog,public as $$
  select md5(jsonb_build_object(
    'id',g.id,'status',g.status,'dong',g.dong,'lot',g.lot,'deal_type',g.deal_type,
    'reviewed_at',g.reviewed_at,
    'hidden',coalesce(v.hidden,g.status='not_ours'),'revision',v.revision,
    'candidates',coalesce((select jsonb_agg(jsonb_build_array(c.id,c.source,c.source_ref,c.deal_type,
      c.price_text,c.dong,c.lot,c.advertised_on) order by c.id)
      from public.pf_deal_candidates c where c.group_id=g.id),'[]'::jsonb)
  )::text)
  from public.pf_deal_groups g
  left join public.pf_past_ad_visibility v on v.group_id=g.id
  where g.id=p_group_id
$$;
revoke all on function public.pf_past_ad_visibility_version(uuid) from public,anon,authenticated,service_role;

drop function if exists public.pf_past_ad_active_excluded(uuid);
-- Read current stock once: checking it again for every group took seconds with real volumes.
create or replace function public.pf_past_ad_active_groups() returns setof uuid
language sql stable security definer set search_path=pg_catalog,public as $$
  with active as materialized (
    select public.pf_past_ad_address_key(p.address) key,normalize(coalesce(p.address,''),NFKC) address,
      p.property_type deal_type,null::text source,null::text source_ref
    from public.property_listings p where p.closed_at is null and p.admin_deleted_at is null
    union all
    select public.pf_past_ad_address_key(i.facts->>'address'),normalize(coalesce(i.facts->>'address',''),NFKC),
      i.facts->>'transaction_type',i.source,i.source_ref
    from public.pf_imported_listings i where i.status in ('waiting','later','posted')
  ), groups as materialized (
    select g.id,g.dong,g.deal_type,public.pf_past_ad_address_key(g.dong||' '||g.lot) key from public.pf_deal_groups g
  )
  select g.id from groups g join active a on a.key=g.key
  union
  select c.group_id from public.pf_deal_candidates c join active a on a.source=c.source and a.source_ref=c.source_ref
  union
  select g.id from groups g join active a on a.key is null and strpos(a.address,g.dong)>0
    and strpos(coalesce(a.deal_type,g.deal_type),g.deal_type)>0
$$;
revoke all on function public.pf_past_ad_active_groups() from public,anon,authenticated,service_role;

create or replace function public.pf_public_past_ads()
returns table(dong text,deal_type text,advertised_month date)
language sql stable security definer set search_path=pg_catalog,public as $$
  with valid_groups as (
    select g.id,g.dong,g.lot,g.deal_type,max(c.advertised_on) latest
    from public.pf_deal_groups g
    join public.pf_deal_candidates c on c.group_id=g.id
    left join public.pf_past_ad_visibility v on v.group_id=g.id
    where not coalesce(v.hidden,g.status='not_ours')
    group by g.id,g.dong,g.lot,g.deal_type
    having bool_and(c.source='직방' and c.dong=g.dong and c.lot=g.lot and c.deal_type=g.deal_type)
  )
  -- The same home counts once even when its advertisements sit in separate groups.
  ,active as materialized (select id from public.pf_past_ad_active_groups() id)
  ,homes as (
    select g.dong,g.lot,g.deal_type,max(g.latest) latest,bool_or(a.id is not null) active
    from valid_groups g left join active a on a.id=g.id group by g.dong,g.lot,g.deal_type
  )
  select g.dong,g.deal_type,date_trunc('month',g.latest)::date as advertised_month
  from homes g
  where g.latest >= (date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')-interval '23 months')::date
    and g.latest < (date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')+interval '1 month')::date
    and not g.active
    and not exists(select from public.pf_deal_groups h
      left join public.pf_past_ad_visibility hv on hv.group_id=h.id
      where (h.dong,h.lot,h.deal_type)=(g.dong,g.lot,g.deal_type) and coalesce(hv.hidden,h.status='not_ours'))
  order by advertised_month desc,g.dong,g.deal_type,g.lot
$$;

create or replace function public.pf_admin_past_ads() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  perform public.pf_require_admin();
  with active as materialized (select id from public.pf_past_ad_active_groups() id)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'status',g.status,'candidates',ads.candidates,
    'hidden',coalesce(v.hidden,g.status='not_ours'),
    'active_excluded',exists(select from active a where a.id=g.id),
    'visibility_version',public.pf_past_ad_visibility_version(g.id)
  ) order by ads.latest desc,g.id),'[]'::jsonb) into result
  from public.pf_deal_groups g
  left join public.pf_past_ad_visibility v on v.group_id=g.id
  cross join lateral (select max(c.advertised_on) latest,jsonb_agg(jsonb_build_object(
    'id',c.id,'source',c.source,'source_ref',c.source_ref,'deal_type',c.deal_type,
    'price_text',c.price_text,'dong',c.dong,'lot',c.lot,'advertised_on',c.advertised_on)
    order by c.advertised_on desc,c.id) candidates
    from public.pf_deal_candidates c where c.group_id=g.id) ads
  where ads.latest is not null;
  return result;
end $$;

create or replace function public.pf_admin_set_past_ad_hidden(
  p_group_id uuid,p_hidden boolean,p_visibility_version text) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.pf_require_admin(); current_version text;
begin
  if p_group_id is null or p_hidden is null or p_visibility_version is null then
    raise exception 'PAST_AD_VISIBILITY_INVALID' using errcode='22023';
  end if;
  -- 069 candidate/status writers use this lock, so membership cannot change between
  -- the version check and the overlay write.
  perform pg_advisory_xact_lock(60069,1);
  perform 1 from public.pf_deal_groups where id=p_group_id for update;
  current_version:=public.pf_past_ad_visibility_version(p_group_id);
  if current_version is null or current_version is distinct from p_visibility_version then
    raise exception 'PAST_AD_GROUP_CHANGED' using errcode='LR691';
  end if;
  insert into public.pf_past_ad_visibility(group_id,hidden,revision,changed_by,changed_at)
    values(p_group_id,p_hidden,gen_random_uuid(),actor,clock_timestamp())
  on conflict(group_id) do update set hidden=excluded.hidden,revision=excluded.revision,
    changed_by=excluded.changed_by,changed_at=excluded.changed_at;
end $$;

-- The replacement is the only anonymous advertisement-history surface.
revoke all on function public.pf_public_brokered_homes() from public,anon,authenticated,service_role;
revoke all on function public.pf_public_past_ads(),public.pf_admin_past_ads(),
  public.pf_admin_set_past_ad_hidden(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.pf_public_past_ads() to anon,authenticated;
grant execute on function public.pf_admin_past_ads(),
  public.pf_admin_set_past_ad_hidden(uuid,boolean,text) to authenticated;
commit;
