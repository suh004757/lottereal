-- Reversible removal from both sites. Keep the listing, photos and history.
begin;
set local lock_timeout = '5s';

alter table public.property_listings
  add column admin_deleted_at timestamptz,
  add column admin_deleted_previous_closed_at timestamptz,
  add constraint property_listings_admin_deleted_state check (
    (admin_deleted_at is null and admin_deleted_previous_closed_at is null)
    or (admin_deleted_at is not null and closed_at is not null)
  );

alter table public.listing_state_audit drop constraint listing_state_audit_action_check;
alter table public.listing_state_audit add constraint listing_state_audit_action_check
  check (action in ('confirm_available', 'close', 'reopen', 'archive', 'restore'));

create function public.admin_set_listing_deleted(p_listing_id uuid, p_deleted boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  actor uuid := auth.uid();
  before_row public.property_listings;
  after_row public.property_listings;
  changed_at timestamptz := now();
begin
  if actor is null or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise insufficient_privilege using message = 'admin role required';
  end if;
  if p_listing_id is null or p_deleted is null then
    raise invalid_parameter_value using message = 'listing and action required';
  end if;

  select p.* into before_row from public.property_listings p where p.id = p_listing_id for update;
  if not found then raise no_data_found using message = 'listing not found'; end if;
  if (before_row.admin_deleted_at is not null) = p_deleted then return p_deleted; end if;

  update public.property_listings p
  set admin_deleted_at = case when p_deleted then changed_at end,
      admin_deleted_previous_closed_at = case when p_deleted then before_row.closed_at end,
      closed_at = case when p_deleted then coalesce(before_row.closed_at, changed_at)
                       else before_row.admin_deleted_previous_closed_at end
  where p.id = p_listing_id
  returning p.* into after_row;

  insert into public.listing_state_audit (listing_id, actor_id, previous_state, new_state, action)
  values (p_listing_id, actor,
    jsonb_build_object('closed_at', before_row.closed_at, 'admin_deleted_at', before_row.admin_deleted_at),
    jsonb_build_object('closed_at', after_row.closed_at, 'admin_deleted_at', after_row.admin_deleted_at),
    case when p_deleted then 'archive' else 'restore' end);
  return p_deleted;
end;
$$;

revoke all on function public.admin_set_listing_deleted(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_listing_deleted(uuid, boolean) to authenticated;

commit;
