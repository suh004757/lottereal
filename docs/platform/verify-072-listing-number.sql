begin;
do $$ begin
  assert exists(select 1 from pg_trigger where tgrelid='public.property_listings'::regclass and tgname='pf_listing_number_072' and tgenabled='O');
  assert has_table_privilege('anon','public.pf_public_listing_numbers','select');
  assert has_table_privilege('authenticated','public.pf_public_listing_numbers','select');
  assert not has_table_privilege('anon','public.pf_public_listing_numbers','insert,update,delete');
  assert not has_table_privilege('authenticated','public.pf_public_listing_numbers','insert,update,delete');
  assert not has_table_privilege('anon','public.pf_listing_number_ledger','select,insert,update,delete');
  assert not has_table_privilege('authenticated','public.pf_listing_number_counters','select,insert,update,delete');
  assert not has_function_privilege('anon','public.pf_admin_listing_numbers(uuid[])','execute');
  assert not has_function_privilege('anon','public.pf_external_inquiry_activity_before_072()','execute');
  assert not exists(select 1 from public.pf_listing_number_ledger l join public.pf_listing_number_counters c using(bucket) where l.serial>c.last_number);
  assert not exists(select 1 from public.pf_public_listing_numbers n join public.property_listings l on l.id=n.listing_id
    where l.closed_at is not null or l.admin_deleted_at is not null or not public.pf_imported_ad_public_visible(l.id));
  assert not exists(select 1 from public.pf_listing_numbers_072 where listing_number is null);
end $$;
rollback;
