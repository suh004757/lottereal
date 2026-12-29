-- 발급 장부와 카운터는 다음 재적용을 위해 남깁니다.
begin;
drop trigger if exists pf_listing_number_072 on public.property_listings;
drop view if exists public.pf_public_listing_numbers;
drop function if exists public.pf_admin_listing_numbers(uuid[]);
drop view if exists public.pf_listing_numbers_072;
drop function if exists public.pf_listing_number_on_insert();
drop function if exists public.pf_assign_listing_number(uuid,text,text);
drop function if exists public.pf_listing_number_bucket(text,text);
notify pgrst, 'reload schema';
commit;
