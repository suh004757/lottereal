-- 067: keep distinct reversible outcomes for imported-listing triage. Apply after 066.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.pf_imported_listings') is null
     or to_regprocedure('public.admin_set_imported_listing(uuid,text,uuid)') is null
     or not exists (select from pg_constraint where conrelid='public.pf_imported_listings'::regclass
       and conname='pf_imported_listings_status_check') then
    raise exception '067 baseline differs';
  end if;
end $$;

lock table public.pf_imported_listings in share row exclusive mode;
alter table public.pf_imported_listings add column if not exists triage_before_rollback text
  check (triage_before_rollback in ('ended','later'));
alter table public.pf_imported_listings drop constraint pf_imported_listings_status_check;
update public.pf_imported_listings set status=triage_before_rollback
  where status='skipped' and triage_before_rollback is not null;
update public.pf_imported_listings set status='later' where status='skipped';
alter table public.pf_imported_listings add constraint pf_imported_listings_status_check
  check (status in ('waiting','posted','ended','later'));

create or replace function public.admin_set_imported_listing(p_id uuid,p_status text,p_listing_id uuid default null) returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := public.pf_require_admin(); current_status text;
begin
  if p_id is null or p_status is null or p_status not in ('waiting','posted','ended','later')
     or (p_status='posted') <> (p_listing_id is not null) then
    raise exception 'IMPORT_INVALID' using errcode='22023';
  end if;
  select p.status into current_status from public.pf_imported_listings p where p.id=p_id for update;
  if not found then raise exception 'IMPORT_NOT_FOUND' using errcode='P0002'; end if;
  if current_status='posted' then raise exception 'IMPORT_ALREADY_POSTED' using errcode='LR067'; end if;
  update public.pf_imported_listings p set status=p_status,listing_id=p_listing_id,
    updated_at=clock_timestamp(),handled_by=actor,triage_before_rollback=null where p.id=p_id;

end $$;

revoke all on function public.admin_set_imported_listing(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_set_imported_listing(uuid,text,uuid) to authenticated;
commit;
