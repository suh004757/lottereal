-- Read-only assertions; no listing data is shown.
begin;
do $$ begin
  assert pg_get_viewdef('public.pf_public_listing_verifications_h1'::regclass) like '%ad_missing%';
  assert (select 'security_barrier=true'=any(reloptions) from pg_class where oid='public.pf_public_listing_verifications_h1'::regclass);
  assert has_table_privilege('anon','public.pf_public_listing_verifications_h1','select');
  assert not has_table_privilege('anon','public.pf_public_listing_verifications_h1','insert');
  assert not has_table_privilege('anon','public.pf_ad_sync_runs','select');
  assert not has_table_privilege('authenticated','public.pf_ad_sync_runs','select');
end $$;
rollback;
