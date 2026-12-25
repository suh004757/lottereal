-- 040: Google-only sign-up. No name is collected; the consent text version is recorded.
-- Run before ENABLE_SIGN_IN is turned on. Needs M1 and an empty pf_members.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regclass('public.pf_members') is null then raise exception 'M1 missing'; end if;
  if exists (select from information_schema.columns where table_schema='public' and table_name='pf_members' and column_name='consent_version') then
    raise exception '040 already applied';
  end if;
  if exists (select from public.pf_members) then raise exception 'pf_members is not empty; review existing consents first'; end if;
end $$;
alter table public.pf_members alter column display_name drop not null;
alter table public.pf_members add column consent_version text not null check (consent_version in ('2026-12-25'));
revoke insert (display_name), update (display_name) on public.pf_members from authenticated;
grant insert (consent_version) on public.pf_members to authenticated;
commit;
