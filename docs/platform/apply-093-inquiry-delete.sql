-- Apply after 092. An admin may erase one customer inquiry for good. Its messages, private link, notes and status history go with it.
-- Only who erased which inquiry number, and when, is kept: no name, phone or text.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null then raise exception '093 prerequisite missing'; end if;
  if to_regclass('public.pf_inquiry_deletions') is not null then raise exception '093 already installed; reconcile manually'; end if;
end $$;
create table public.pf_inquiry_deletions (
  inquiry_id uuid primary key,
  received_at timestamptz,
  deleted_by uuid not null,
  deleted_at timestamptz not null default clock_timestamp()
);
alter table public.pf_inquiry_deletions enable row level security;
revoke all on public.pf_inquiry_deletions from public, anon, authenticated, service_role;

-- False means it was already gone.
create function public.pf_admin_inquiry_delete(p_id uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pf_require_admin(); received timestamptz;
begin
  delete from public.inquiries where id = p_id returning created_at into received;
  if not found then return false; end if;
  insert into public.pf_inquiry_deletions(inquiry_id, received_at, deleted_by) values (p_id, received, actor);
  return true;
end $$;
revoke all on function public.pf_admin_inquiry_delete(uuid) from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_inquiry_delete(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
