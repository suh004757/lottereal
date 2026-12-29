begin;
do $$ begin
  assert has_function_privilege('anon','public.pf_listing_sun_scene(uuid)','execute');
  assert not has_table_privilege('anon','public.pf_listing_sun','select,insert,update,delete');
  assert not has_table_privilege('authenticated','public.pf_listing_sun','select,insert,update,delete');
  assert not exists(select 1 from public.pf_listing_sun s where public.pf_listing_sun_read(s.listing_id) is null and public.pf_listing_sun_scene(s.listing_id) is not null);
  assert not exists(select 1 from public.pf_listing_sun where scene->>'dir' is distinct from direction and scene is not null);
end $$;
rollback;
