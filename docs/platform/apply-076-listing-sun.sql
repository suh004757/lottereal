-- 076: 매물별 햇빛 예상 시간. 계산한 시간만 둡니다. 지도 좌표, 건물 모양, 층수, 거리는 넣지 않습니다. 071 뒤에 실행합니다.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
create table if not exists public.pf_listing_sun (
  listing_id uuid primary key references public.property_listings(id) on delete cascade,
  direction text not null,
  direction_basis text not null,
  -- 계산할 때 쓴 광고의 층(또는 저층/중층/고층). 광고 값이 바뀌면 옛 계산을 감추는 데만 쓰고 공개하지 않습니다.
  floor_key text not null,
  winter_min numeric(3,1) not null, winter_max numeric(3,1) not null,
  spring_min numeric(3,1) not null, spring_max numeric(3,1) not null,
  summer_min numeric(3,1) not null, summer_max numeric(3,1) not null,
  computed_on date not null,
  check (0<=winter_min and winter_min<=winter_max and winter_max<=15),
  check (0<=spring_min and spring_min<=spring_max and spring_max<=15),
  check (0<=summer_min and summer_min<=summer_max and summer_max<=15)
);
alter table public.pf_listing_sun enable row level security;
revoke all on public.pf_listing_sun from public,anon,authenticated,service_role;

create or replace function public.pf_listing_sun_read(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('direction',s.direction,'direction_basis',s.direction_basis,
    'winter',jsonb_build_array(s.winter_min,s.winter_max),'spring',jsonb_build_array(s.spring_min,s.spring_max),
    'summer',jsonb_build_array(s.summer_min,s.summer_max),'computed_on',s.computed_on)
  from public.pf_listing_sun s
  join public.property_listings l on l.id=s.listing_id and l.closed_at is null and l.admin_deleted_at is null
  join public.pf_imported_ad_publications p on p.listing_id=s.listing_id
  where s.listing_id=p_id and public.pf_imported_ad_public_visible(s.listing_id)
    and p.published_facts->>'direction'=s.direction and p.published_facts->>'direction_basis'=s.direction_basis
    and coalesce(p.published_facts->>'floor',p.published_facts->>'floor_band')=s.floor_key;
$$;
revoke all on function public.pf_listing_sun_read(uuid) from public,anon,authenticated,service_role;
grant execute on function public.pf_listing_sun_read(uuid) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
