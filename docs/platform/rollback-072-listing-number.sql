-- 발급 장부와 카운터는 다음 재적용을 위해 남깁니다.
begin;
do $$ begin
  if to_regprocedure('public.pf_external_inquiry_activity_before_072()') is not null then
    drop function public.get_external_inquiry_activity();
    alter function public.pf_external_inquiry_activity_before_072() rename to get_external_inquiry_activity;
    grant execute on function public.get_external_inquiry_activity() to anon,authenticated;
  end if;
end $$;
drop trigger if exists pf_listing_number_072 on public.property_listings;
drop view if exists public.pf_public_listing_numbers;
drop function if exists public.pf_admin_listing_numbers(uuid[]);
drop view if exists public.pf_listing_numbers_072;
drop function if exists public.pf_listing_number_on_insert();
drop function if exists public.pf_assign_listing_number(uuid,text,text);
drop function if exists public.pf_listing_number_bucket(text,text);
notify pgrst, 'reload schema';
commit;
