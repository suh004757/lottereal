-- Run after 071. Catalog and grant verification only; behavior lives in tests/imported_ad_071_db_behavior.sql.
begin;
set local statement_timeout='30s';
set local plpgsql.check_asserts=on;
do $$ begin
  assert to_regprocedure('public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)') is not null;
  assert (select p.proargnames[1:p.pronargs] from pg_proc p
    where p.oid='public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)'::regprocedure)
      = array['p_id','p_facts','p_expected_updated_at'];
  assert has_function_privilege('authenticated','public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)','execute');
  assert not has_function_privilege('anon','public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)','execute');
  assert not has_function_privilege('service_role','public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)','execute');
  assert (select relrowsecurity and relforcerowsecurity from pg_class
    where oid='public.pf_imported_ad_publications'::regclass);
  assert (select relrowsecurity and relforcerowsecurity from pg_class
    where oid='public.pf_imported_ad_field_provenance'::regclass);
  assert (select relrowsecurity and relforcerowsecurity from pg_class
    where oid='public.pf_imported_ad_renewals'::regclass);
  assert has_function_privilege('authenticated','public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz)','execute');
  assert not has_function_privilege('anon','public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz)','execute');
  assert exists(select from pg_policy where polrelid='public.property_listings'::regclass
    and polname='property_listings_imported_ad_071' and not polpermissive);
  assert not exists(select from unnest(array['anon','authenticated','service_role']) r
    cross join unnest(array['public.pf_imported_ad_publications','public.pf_imported_ad_field_provenance','public.pf_imported_ad_renewals']) t
    where has_table_privilege(r,t,'select,insert,update,delete'));
  assert not exists(select from pg_trigger where tgrelid='public.pf_owner_confirmations'::regclass
    and tgname='pf_imported_ad_owner_promote' and not tgisinternal);
  assert (select relrowsecurity and relforcerowsecurity from pg_class
    where oid='public.pf_imported_ad_trusted_fields'::regclass);
  assert has_function_privilege('service_role','public.pf_record_imported_ad_trusted_field(uuid,text,timestamptz,jsonb,timestamptz)','execute');
  assert not has_function_privilege('authenticated','public.pf_record_imported_ad_trusted_field(uuid,text,timestamptz,jsonb,timestamptz)','execute');
  assert exists(select from pg_trigger where tgrelid='public.property_listings'::regclass
    and tgname='pf_imported_ad_close_withdraw' and tgenabled='O' and not tgisinternal);
  assert (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid='public.pf_listing_verifications'::regclass
      and conname='pf_listing_verifications_tier_check') like '%ad_unconfirmed%';
  assert exists(select from information_schema.columns where table_schema='public'
    and table_name='pf_public_listing_verifications_h1' and column_name='imported_field_provenance');
end $$;
rollback;
select '071 structure verify: ok' as result;
