-- 화면은 이 함수가 없으면 햇빛 칸을 그리지 않습니다. 계산값은 다시 켤 때를 위해 남깁니다.
begin;
drop function if exists public.pf_listing_sun_read(uuid);
notify pgrst, 'reload schema';
commit;
