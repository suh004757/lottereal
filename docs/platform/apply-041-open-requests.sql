-- 041: let visitors submit a listing request. Insert only, form columns only, no reading back.
-- Existing row policy, consent checks and the 3-a-day limit stay in force.
begin;
set local lock_timeout = '2s';
do $$ begin
  if to_regclass('public.pf_listing_requests') is null
     or not (select relrowsecurity from pg_class where oid='public.pf_listing_requests'::regclass)
     or not exists (select from pg_policies where schemaname='public' and tablename='pf_listing_requests' and policyname='pf_requests_submit' and cmd='INSERT' and roles=array['anon']::name[])
     or not exists (select from pg_trigger where tgrelid='public.pf_listing_requests'::regclass and tgname='pf_listing_requests_bound_insert' and tgenabled='O')
     or has_any_column_privilege('anon','public.pf_listing_requests','INSERT') then
    raise exception '041 baseline differs';
  end if;
end $$;
grant insert (transaction_type,property_type,address_text,district,price_manwon,deposit_manwon,monthly_rent_manwon,
  available_from,area_m2,description,owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent)
  on public.pf_listing_requests to anon;
commit;
