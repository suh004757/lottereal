begin;
do $$ begin
  assert (select relrowsecurity from pg_class where oid='public.pf_listing_sun'::regclass);
  assert not has_table_privilege('anon','public.pf_listing_sun','select,insert,update,delete');
  assert not has_table_privilege('authenticated','public.pf_listing_sun','select,insert,update,delete');
  assert has_function_privilege('anon','public.pf_listing_sun_read(uuid)','execute');
  assert not exists(select 1 from information_schema.columns where table_schema='public' and table_name='pf_listing_sun'
    and column_name ~ '(lat|lon|coord|geom|distance|height|address)');
  assert not exists(select 1 from public.pf_listing_sun s join public.property_listings l on l.id=s.listing_id
    where (l.closed_at is not null or l.admin_deleted_at is not null) and public.pf_listing_sun_read(s.listing_id) is not null);
  assert not exists(select 1 from public.pf_listing_sun s where public.pf_listing_sun_read(s.listing_id) ? 'floor_key');
end $$;
rollback;
