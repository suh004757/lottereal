-- 069: privately review duplicate brokered-home evidence and publish only coarse deal facts.
-- Canonical public values: deal_type 매매/전세/월세/단기임대; home_type
-- 아파트/오피스텔/빌라/단독주택/상가주택; area_band
-- 전용 40㎡ 미만/전용 40~60㎡/전용 60~85㎡/전용 85㎡ 초과.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null
     or to_regprocedure('public.pf_import_value_has_private(jsonb)') is null then
    raise exception '069 prerequisite missing';
  end if;
end $$;

create or replace function public.pf_deal_key_part(value text) returns text
language sql immutable set search_path = pg_catalog as $$
  select regexp_replace(normalize(btrim(value), NFKC), '[[:space:]]+', '', 'g')
$$;
revoke all on function public.pf_deal_key_part(text) from public,anon,authenticated,service_role;

-- These tables remain private on rollback so reviewed evidence is never destroyed.
create table if not exists public.pf_deal_groups (
  id uuid primary key default gen_random_uuid(),
  dong text not null check (dong in ('잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동','장지동','위례동','오금동','오륜동','마천동','거여동','풍납동')),
  lot text not null check (lot ~ '^(산)?[0-9]{1,4}(-[0-9]{1,4})?$'),
  deal_type text not null check (deal_type in ('매매','전세','월세','단기임대')),
  is_primary boolean not null default true,
  status text not null default 'waiting' check (status in ('waiting','ours','not_ours')),
  deal_month date,
  home_type text,
  area_band text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (deal_month is null or deal_month=date_trunc('month',deal_month)::date),
  check (home_type is null or home_type in ('아파트','오피스텔','빌라','단독주택','상가주택')),
  check (area_band is null or area_band in ('전용 40㎡ 미만','전용 40~60㎡','전용 60~85㎡','전용 85㎡ 초과')),
  check ((status='ours' and deal_month is not null and home_type is not null
          and reviewed_by is not null and reviewed_at is not null)
      or (status='not_ours' and deal_month is null and home_type is null and area_band is null
          and reviewed_by is not null and reviewed_at is not null)
      or (status='waiting' and deal_month is null and home_type is null and area_band is null
          and reviewed_by is null and reviewed_at is null))
);
create unique index if not exists pf_deal_groups_primary_key_idx
  on public.pf_deal_groups(dong,lot,deal_type) where is_primary;
create index if not exists pf_deal_groups_review_idx
  on public.pf_deal_groups(status,deal_month,id);
alter table public.pf_deal_groups enable row level security;
alter table public.pf_deal_groups force row level security;
revoke all on table public.pf_deal_groups from public,anon,authenticated,service_role;

create table if not exists public.pf_deal_candidates (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.pf_deal_groups(id),
  source text not null check (char_length(source) between 1 and 80 and source ~ '^[0-9A-Za-z가-힣._-]+$'),
  source_ref text not null check (char_length(source_ref) between 1 and 160 and source_ref ~ '^[0-9A-Za-z._:/-]+$'),
  deal_type text not null check (deal_type in ('매매','전세','월세','단기임대')),
  price_text text not null check (char_length(price_text) between 1 and 200),
  dong text not null,
  lot text not null,
  advertised_on date not null,
  imported_at timestamptz not null default clock_timestamp(),
  unique (source,source_ref),
  check (not public.pf_import_value_has_private(to_jsonb(price_text)))
);
create index if not exists pf_deal_candidates_group_idx on public.pf_deal_candidates(group_id,id);
alter table public.pf_deal_candidates enable row level security;
alter table public.pf_deal_candidates force row level security;
revoke all on table public.pf_deal_candidates from public,anon,authenticated,service_role;

create or replace function public.pf_admin_import_deal_candidates(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); item jsonb; g uuid;
  normalized_dong text; normalized_lot text; inserted_count int := 0; skipped_count int := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>200
     or octet_length(p_rows::text)>1048576 then
    raise exception 'DEAL_IMPORT_INVALID' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(60069,1);
  for item in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(item) is distinct from 'object'
       or not (item ?& array['source','source_ref','deal_type','price_text','dong','lot','advertised_on'])
       or exists(select from jsonb_object_keys(item) k where k not in
          ('source','source_ref','deal_type','price_text','dong','lot','advertised_on'))
       or jsonb_typeof(item->'source') is distinct from 'string'
       or jsonb_typeof(item->'source_ref') is distinct from 'string'
       or jsonb_typeof(item->'deal_type') is distinct from 'string'
       or jsonb_typeof(item->'price_text') is distinct from 'string'
       or jsonb_typeof(item->'dong') is distinct from 'string'
       or jsonb_typeof(item->'lot') is distinct from 'string'
       or jsonb_typeof(item->'advertised_on') is distinct from 'string'
       or char_length(item->>'source') not between 1 and 80
       or item->>'source' !~ '^[0-9A-Za-z가-힣._-]+$'
       or char_length(item->>'source_ref') not between 1 and 160
       or item->>'source_ref' !~ '^[0-9A-Za-z._:/-]+$'
       or item->>'deal_type' not in ('매매','전세','월세','단기임대')
       or char_length(item->>'price_text') not between 1 and 200
       or item->>'advertised_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or public.pf_import_value_has_private(item) then
      raise exception 'DEAL_IMPORT_INVALID' using errcode='22023';
    end if;
    begin
      perform (item->>'advertised_on')::date;
    exception when others then
      raise exception 'DEAL_IMPORT_INVALID' using errcode='22023';
    end;
    normalized_dong := public.pf_deal_key_part(item->>'dong');
    normalized_lot := public.pf_deal_key_part(item->>'lot');
    if normalized_dong not in ('잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동','장지동','위례동','오금동','오륜동','마천동','거여동','풍납동')
       or normalized_lot !~ '^(산)?[0-9]{1,4}(-[0-9]{1,4})?$' then
      raise exception 'DEAL_IMPORT_INVALID' using errcode='22023';
    end if;
    if exists(select from public.pf_deal_candidates c
              where (c.source,c.source_ref)=(item->>'source',item->>'source_ref')) then
      skipped_count := skipped_count+1;
      continue;
    end if;
    insert into public.pf_deal_groups(dong,lot,deal_type,is_primary)
      values(normalized_dong,normalized_lot,item->>'deal_type',true)
      on conflict (dong,lot,deal_type) where is_primary do nothing;
    select id into strict g from public.pf_deal_groups
      where (dong,lot,deal_type,is_primary)=(normalized_dong,normalized_lot,item->>'deal_type',true);
    insert into public.pf_deal_candidates(group_id,source,source_ref,deal_type,price_text,dong,lot,advertised_on)
      values(g,item->>'source',item->>'source_ref',item->>'deal_type',item->>'price_text',
             normalized_dong,normalized_lot,(item->>'advertised_on')::date);
    inserted_count := inserted_count+1;
  end loop;
  return jsonb_build_object('inserted',inserted_count,'skipped',skipped_count);
end $$;

create or replace function public.pf_admin_deal_groups() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog,public as $$
declare result jsonb;
begin
  perform public.pf_require_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'status',g.status,'deal_month',g.deal_month,'home_type',g.home_type,'area_band',g.area_band,
    'candidates',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'source',c.source,'source_ref',c.source_ref,'deal_type',c.deal_type,
      'price_text',c.price_text,'dong',c.dong,'lot',c.lot,'advertised_on',c.advertised_on)
      order by c.advertised_on,c.id) from public.pf_deal_candidates c where c.group_id=g.id),'[]'::jsonb)
    ) order by g.created_at,g.id),'[]'::jsonb) into result
  from public.pf_deal_groups g
  where exists(select from public.pf_deal_candidates c where c.group_id=g.id);
  return result;
end $$;

create or replace function public.pf_admin_judge_deal(p_group_id uuid,p_status text,p_deal_month date,
  p_home_type text,p_area_band text) returns void
language plpgsql security definer set search_path = pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); old_status text;
begin
  if p_group_id is null or p_status is null or p_status not in ('ours','not_ours')
     or (p_status='ours' and (p_deal_month is null or p_deal_month<>date_trunc('month',p_deal_month)::date
       or p_home_type is null or p_home_type not in ('아파트','오피스텔','빌라','단독주택','상가주택')
       or (p_area_band is not null and p_area_band not in ('전용 40㎡ 미만','전용 40~60㎡','전용 60~85㎡','전용 85㎡ 초과'))))
     or (p_status='not_ours' and (p_deal_month is not null or p_home_type is not null or p_area_band is not null)) then
    raise exception 'DEAL_JUDGMENT_INVALID' using errcode='22023';
  end if;
  select status into old_status from public.pf_deal_groups where id=p_group_id for update;
  if not found then raise exception 'DEAL_GROUP_NOT_FOUND' using errcode='P0002'; end if;
  if old_status<>'waiting' then raise exception 'DEAL_ALREADY_JUDGED' using errcode='55000'; end if;
  update public.pf_deal_groups set status=p_status,
    deal_month=case when p_status='ours' then p_deal_month end,
    home_type=case when p_status='ours' then p_home_type end,
    area_band=case when p_status='ours' then p_area_band end,
    reviewed_by=actor,reviewed_at=clock_timestamp() where id=p_group_id;
end $$;

create or replace function public.pf_admin_undo_deal(p_group_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog,public as $$
declare changed int;
begin
  perform public.pf_require_admin();
  update public.pf_deal_groups set status='waiting',deal_month=null,home_type=null,area_band=null,
    reviewed_by=null,reviewed_at=null where id=p_group_id and status<>'waiting';
  get diagnostics changed=row_count;
  if changed=0 then raise exception 'DEAL_GROUP_NOT_JUDGED' using errcode='55000'; end if;
end $$;

create or replace function public.pf_admin_split_deal(p_group_id uuid,p_candidate_id uuid) returns uuid
language plpgsql security definer set search_path = pg_catalog,public as $$
declare source_group public.pf_deal_groups; new_group uuid; candidate_count int;
begin
  perform public.pf_require_admin();
  select * into source_group from public.pf_deal_groups where id=p_group_id for update;
  if not found then raise exception 'DEAL_GROUP_NOT_FOUND' using errcode='P0002'; end if;
  if source_group.status<>'waiting' then raise exception 'DEAL_GROUP_ALREADY_JUDGED' using errcode='55000'; end if;
  select count(*) into candidate_count from public.pf_deal_candidates where group_id=p_group_id;
  if candidate_count<2 or not exists(select from public.pf_deal_candidates where id=p_candidate_id and group_id=p_group_id) then
    raise exception 'DEAL_SPLIT_INVALID' using errcode='22023';
  end if;
  insert into public.pf_deal_groups(dong,lot,deal_type,is_primary)
    values(source_group.dong,source_group.lot,source_group.deal_type,false) returning id into new_group;
  update public.pf_deal_candidates set group_id=new_group where id=p_candidate_id and group_id=p_group_id;
  return new_group;
end $$;

create or replace function public.pf_public_brokered_homes()
returns table(dong text,home_type text,deal_type text,area_band text,deal_month date)
language sql stable security definer set search_path = pg_catalog,public as $$
  select g.dong,g.home_type,g.deal_type,g.area_band,g.deal_month
  from public.pf_deal_groups g
  where g.status='ours'
    and g.dong in ('잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동','장지동','위례동','오금동','오륜동','마천동','거여동','풍납동')
    and g.home_type in ('아파트','오피스텔','빌라','단독주택','상가주택')
    and g.deal_type in ('매매','전세','월세','단기임대')
    and (g.area_band is null or g.area_band in ('전용 40㎡ 미만','전용 40~60㎡','전용 60~85㎡','전용 85㎡ 초과'))
    and g.deal_month between (date_trunc('month',current_date)-interval '35 months')::date
                         and date_trunc('month',current_date)::date
  order by g.deal_month desc,g.dong,g.home_type,g.deal_type,g.area_band,g.id
$$;

revoke all on function public.pf_admin_import_deal_candidates(jsonb),public.pf_admin_deal_groups(),
  public.pf_admin_judge_deal(uuid,text,date,text,text),public.pf_admin_undo_deal(uuid),
  public.pf_admin_split_deal(uuid,uuid),public.pf_public_brokered_homes()
  from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_import_deal_candidates(jsonb),public.pf_admin_deal_groups(),
  public.pf_admin_judge_deal(uuid,text,date,text,text),public.pf_admin_undo_deal(uuid),
  public.pf_admin_split_deal(uuid,uuid) to authenticated;
grant execute on function public.pf_public_brokered_homes() to anon,authenticated;
commit;
