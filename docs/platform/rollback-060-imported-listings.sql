-- 060 rollback deletes the private staging queue. Back it up only if authorized.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function if exists public.admin_set_imported_listing(uuid,text,uuid);
drop function if exists public.admin_list_imported_listings(text,int,int);
drop function if exists public.admin_import_listings(jsonb);
drop table if exists public.pf_imported_listings;
drop function if exists public.pf_import_checks_valid(jsonb);
drop function if exists public.pf_import_facts_valid(jsonb);
drop function if exists public.pf_import_value_has_private(jsonb);
commit;
