-- 076의 읽기 함수로 되돌려 "3D로 보기" 단추를 숨깁니다. 저장한 모양은 남깁니다.
begin;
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
drop function if exists public.pf_listing_sun_scene(uuid);
notify pgrst, 'reload schema';
commit;
