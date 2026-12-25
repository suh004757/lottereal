-- Apply once after M1. No changes to table privileges or public publication.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create function public.pf_admin_link_listing_request(p_request_id uuid, p_listing_id uuid)
returns uuid language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  request_row public.pf_listing_requests%rowtype;
  listing_closed_at timestamptz;
begin
  -- Lock the request first, then the listing. Status changes use the same request row lock.
  select r.* into request_row from public.pf_listing_requests r
    where r.id = p_request_id for update;
  if not found then
    raise exception 'request unavailable' using errcode = '22023';
  end if;
  select p.closed_at into listing_closed_at from public.property_listings p
    where p.id = p_listing_id for update;
  if not found then
    raise exception 'listing unavailable' using errcode = '22023';
  end if;
  if request_row.status = 'published' and request_row.published_listing_id = p_listing_id then
    return p_listing_id;
  end if;
  if request_row.status not in ('new', 'reviewing') or request_row.published_listing_id is not null then
    raise exception 'request unavailable' using errcode = '22023';
  end if;
  if listing_closed_at is not null then
    raise exception 'listing unavailable' using errcode = '22023';
  end if;

  -- The existing BEFORE UPDATE trigger sets terminal_at; request_status audits
  -- must not include listing_id or verification_id.
  update public.pf_listing_requests r
    set status = 'published', published_listing_id = p_listing_id,
        reject_reason = null, updated_at = clock_timestamp()
    where r.id = p_request_id;
  insert into public.pf_request_audit(request_id, actor_id, action, previous_status, new_status)
    values (p_request_id, actor, 'request_status', request_row.status, 'published');
  return p_listing_id;
end;
$$;
revoke all on function public.pf_admin_link_listing_request(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_link_listing_request(uuid, uuid) to authenticated;
commit;
