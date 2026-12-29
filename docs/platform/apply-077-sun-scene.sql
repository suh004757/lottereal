-- 077: 3D 햇빛 그림에 쓰는 단순한 모양. 대상 건물을 가운데 둔 0.5m 단위 값이며 주소, 지번, 실제 좌표, 층수는 넣지 않습니다. 076 뒤에 실행합니다.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
alter table public.pf_listing_sun add column if not exists scene jsonb;
alter table public.pf_listing_sun drop constraint if exists pf_listing_sun_scene_shape;
alter table public.pf_listing_sun add constraint pf_listing_sun_scene_shape check (scene is null or (
  jsonb_typeof(scene)='object' and scene-array['b','wall','z','dir']='{}'::jsonb and scene ?& array['b','wall','z','dir']
  and jsonb_typeof(scene->'b')='array' and jsonb_array_length(scene->'b') between 1 and 60 and octet_length(scene::text)<16384));

-- 그림이 있는 매물에만 단추를 보이도록 has_scene을 더합니다.
create or replace function public.pf_listing_sun_read(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('direction',s.direction,'direction_basis',s.direction_basis,
    'winter',jsonb_build_array(s.winter_min,s.winter_max),'spring',jsonb_build_array(s.spring_min,s.spring_max),
    'summer',jsonb_build_array(s.summer_min,s.summer_max),'computed_on',s.computed_on,'has_scene',s.scene is not null)
  from public.pf_listing_sun s
  join public.property_listings l on l.id=s.listing_id and l.closed_at is null and l.admin_deleted_at is null
  join public.pf_imported_ad_publications p on p.listing_id=s.listing_id
  where s.listing_id=p_id and public.pf_imported_ad_public_visible(s.listing_id)
    and p.published_facts->>'direction'=s.direction and p.published_facts->>'direction_basis'=s.direction_basis
    and coalesce(p.published_facts->>'floor',p.published_facts->>'floor_band')=s.floor_key;
$$;

-- 076의 공개 조건을 그대로 따릅니다. 햇빛 시간이 숨겨지면 그림도 숨겨집니다.
create or replace function public.pf_listing_sun_scene(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select s.scene from public.pf_listing_sun s where s.listing_id=p_id and public.pf_listing_sun_read(p_id) is not null;
$$;
revoke all on function public.pf_listing_sun_scene(uuid) from public,anon,authenticated,service_role;
grant execute on function public.pf_listing_sun_scene(uuid) to anon,authenticated;
notify pgrst, 'reload schema';
commit;
