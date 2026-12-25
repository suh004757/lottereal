-- Read-only. Every column must be true.
select
  (select is_nullable='YES' from information_schema.columns where table_schema='public' and table_name='pf_members' and column_name='display_name') as name_optional,
  (select is_nullable='NO' from information_schema.columns where table_schema='public' and table_name='pf_members' and column_name='consent_version') as consent_required,
  has_column_privilege('authenticated','public.pf_members','consent_version','INSERT') as member_can_consent,
  not has_column_privilege('authenticated','public.pf_members','display_name','INSERT') as name_not_collected,
  not has_column_privilege('authenticated','public.pf_members','terms_accepted_at','INSERT') as time_is_server_set,
  not has_any_column_privilege('authenticated','public.pf_members','UPDATE') as member_cannot_edit,
  not has_any_column_privilege('anon','public.pf_members','SELECT,INSERT,UPDATE') as anon_closed,
  (select relrowsecurity from pg_class where oid='public.pf_members'::regclass) as rls_on;
