-- 068: expose field-specific official title-register evidence without unit data. Apply after 067.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regclass('public.pf_listing_verifications') is null
     or to_regclass('public.pf_public_listing_verifications_h1') is null then
    raise exception '068 prerequisite missing';
  end if;
end $$;

-- Only a trusted server process may write rows after comparing a public title-register
-- snapshot with the exact immutable verification. Unit identifiers and unit-derived
-- area/floor values have no representable column or allowed field here.
create table if not exists public.pf_listing_official_field_evidence (
  verification_id uuid not null references public.pf_listing_verifications(id) on delete cascade,
  field text not null check (field in ('use','approved_on','total_floors','parking')),
  official_value jsonb not null check (jsonb_typeof(official_value) in ('string','number')),
  checked_at timestamptz not null,
  verified_location text not null,
  listing_address text,
  primary key (verification_id,field)
);
alter table public.pf_listing_official_field_evidence enable row level security;
alter table public.pf_listing_official_field_evidence force row level security;
revoke all on public.pf_listing_official_field_evidence from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.pf_listing_official_field_evidence to service_role;

-- Capture only title-register fields that still equal the newly published values.
-- The parcel and building are resolved against the private server cache; browser
-- metadata is neither accepted nor copied. Multiple buildings fail closed unless
-- the public location identifies exactly one building dong.
create function public.pf_capture_listing_official_evidence() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare parts text[]; dong_code text; cache_row public.building_register_cache; item jsonb;
  chosen jsonb; matches integer := 0; building_dong text; address_dongs text[];
  location_text text := new.legal_display->>'location'; current_address text;
begin
  if jsonb_typeof(new.legal_display) is distinct from 'object' then return new; end if;
  if location_text ~ '[0-9]+[[:space:]]*호' then return new; end if;
  parts := regexp_match(location_text,
    '(?:^|[[:space:]])(잠실동|신천동|풍납동|송파동|석촌동|삼전동|가락동|문정동|장지동|방이동|오금동|거여동|마천동)[[:space:]]+(산[[:space:]]*)?([0-9]{1,4})(?:[[:space:]]*-[[:space:]]*([0-9]{1,4}))?(?:[[:space:]]*번지)?(?=$|[[:space:],()])(.*)$');
  if parts is null or parts[5] ~ '^[[:space:]]*-' then return new; end if;
  dong_code := case parts[1] when '잠실동' then '10100' when '신천동' then '10200' when '풍납동' then '10300'
    when '송파동' then '10400' when '석촌동' then '10500' when '삼전동' then '10600' when '가락동' then '10700'
    when '문정동' then '10800' when '장지동' then '10900' when '방이동' then '11100' when '오금동' then '11200'
    when '거여동' then '11300' when '마천동' then '11400' end;
  select c.* into cache_row from public.building_register_cache c
    where (c.bjdong_cd,c.plat_gb_cd,c.bun,c.ji)=(dong_code,case when parts[2] is null then '0' else '1' end,
      lpad(parts[3],4,'0'),lpad(coalesce(parts[4],''),4,'0'))
      and c.fetched_at>statement_timestamp()-interval '30 days';
  if not found then return new; end if;
  select array_agg(hit[1]) into address_dongs
    from regexp_matches(parts[5], '(?<![0-9A-Za-z가-힣-])([0-9A-Za-z가-힣-]+[[:space:]]*동)(?![0-9A-Za-z가-힣-])', 'g') hit;
  if coalesce(cardinality(address_dongs),0)>1 then return new; end if;
  building_dong := upper(regexp_replace(regexp_replace(address_dongs[1],'[[:space:]]','','g'), '^0+(?=[0-9])',''));
  if building_dong is null then
    if jsonb_array_length(cache_row.buildings)<>1 then return new; end if;
    chosen := cache_row.buildings->0;
  else
    for item in select value from jsonb_array_elements(cache_row.buildings) loop
      if upper(regexp_replace(regexp_replace(item->>'dong','[[:space:]]','','g'),'^0+(?=[0-9])',''))=building_dong then
        chosen := item; matches := matches+1;
      end if;
    end loop;
    if matches<>1 then return new; end if;
  end if;
  if jsonb_typeof(chosen) is distinct from 'object' then return new; end if;
  select p.address into current_address from public.property_listings p where p.id=new.listing_id;
  insert into public.pf_listing_official_field_evidence(verification_id,field,official_value,checked_at,verified_location,listing_address)
  select new.id,x.field,x.value,cache_row.fetched_at,location_text,current_address from (values
    ('use',chosen->'mainUse'),('approved_on',chosen->'approvalDate'),
    ('total_floors',chosen->'aboveFloors'),('parking',chosen->'parking')) x(field,value)
  where jsonb_typeof(x.value) in ('string','number') and x.value=new.legal_display->x.field
    and (x.field<>'parking' or new.legal_display->>'parking_basis'='건축물대장상 총');
  return new;
end $$;
revoke all on function public.pf_capture_listing_official_evidence() from public,anon,authenticated,service_role;
create trigger pf_listing_official_evidence_capture after insert on public.pf_listing_verifications
  for each row execute function public.pf_capture_listing_official_evidence();

create or replace view public.pf_public_listing_verifications_h1 with (security_barrier = true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    coalesce((select jsonb_object_agg(e.field,jsonb_build_object(
      'source','국토교통부 건축물대장',
      'checked_on',(e.checked_at at time zone 'Asia/Seoul')::date
    )) from public.pf_listing_official_field_evidence e
      where e.verification_id=v.id
        and e.verified_location=v.legal_display->>'location'
        and e.listing_address is not distinct from (select p.address from public.property_listings p where p.id=v.listing_id)
        and e.official_value=v.legal_display->e.field
        and (e.field<>'parking' or v.legal_display->>'parking_basis'='건축물대장상 총')),'{}'::jsonb)
      as official_field_evidence
  from public.pf_listing_verifications v
  where public.pf_verification_is_visible(v.id,v.listing_id)
    and coalesce(v.legal_display->>'location','') !~ '[0-9]+[[:space:]]*호';
revoke all on public.pf_public_listing_verifications_h1 from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_verifications_h1 to anon,authenticated;
commit;