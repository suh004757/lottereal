-- Turn ENABLE_SIGN_IN off first. Stops if members exist, so no consent record is lost.
begin;
set local lock_timeout = '2s';
do $$ begin
  if exists (select from public.pf_members) then raise exception 'members exist; keep 040 and turn sign-in off instead'; end if;
end $$;
revoke insert (consent_version) on public.pf_members from authenticated;
alter table public.pf_members drop column consent_version;
alter table public.pf_members alter column display_name set not null;
grant insert (display_name), update (display_name) on public.pf_members to authenticated;
commit;
