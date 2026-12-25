-- Turn ENABLE_REQUESTS off first. Requests already received stay for the admin to handle.
revoke insert (transaction_type,property_type,address_text,district,price_manwon,deposit_manwon,monthly_rent_manwon,
  available_from,area_m2,description,owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent)
  on public.pf_listing_requests from anon;
