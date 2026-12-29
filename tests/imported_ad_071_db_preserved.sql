set local plpgsql.check_asserts=on;
do $$ begin
  assert (select count(*)=1 from ad_071_before);
  assert not exists(select * from ad_071_before except select * from ad_071_snapshot);
  assert not exists(select * from ad_071_snapshot except select * from ad_071_before);
end $$;
set local role anon;
do $$ begin
  assert not exists(select from public.property_listings where id='30000000-0000-4000-8000-000000000071');
  assert not exists(select from public.pf_public_listing_verifications_h1 where listing_id='30000000-0000-4000-8000-000000000071');
end $$;
reset role;
