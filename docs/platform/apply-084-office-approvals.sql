-- Apply after 083. A 중개보조원 prepares a listing or a change; a 대표 or 소속공인중개사 of the
-- same office checks it and publishes it under their own name. Nothing an assistant sends is public
-- until then. Closing a finished listing stays open to everyone in the office.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regprocedure('public.member_update_listing(uuid,jsonb)') is null
     or to_regprocedure('public.pf_my_membership(boolean)') is null then
    raise exception '084 prerequisite missing: apply P2-M1 first';
  end if;
  if to_regclass('public.pf_member_listing_drafts') is not null then
    raise exception '084 already installed; reconcile manually';
  end if;
end $$;

create table public.pf_member_listing_drafts (
  id uuid primary key default gen_random_uuid(),
  office_id uuid not null references public.pf_offices(id),
  listing_id uuid references public.pf_member_listings(id),
  -- The listing as it was when the change was written; a later edit makes the request stale.
  listing_updated_at timestamptz,
  payload jsonb not null,
  status text not null default 'waiting' check (status in ('waiting','approved','declined','withdrawn')),
  requested_by uuid not null,
  requested_at timestamptz not null default clock_timestamp(),
  decided_by uuid,
  decided_at timestamptz,
  note text check (char_length(note) between 1 and 300),
  result_listing_id uuid references public.pf_member_listings(id),
  check ((listing_id is null) = (listing_updated_at is null)),
  check ((status = 'waiting') = (decided_at is null)),
  check ((decided_by is null) = (decided_at is null)),
  check ((status = 'approved') = (result_listing_id is not null))
);
create index pf_member_listing_drafts_office on public.pf_member_listing_drafts(office_id, status, requested_at);
alter table public.pf_member_listing_drafts enable row level security;
revoke all on public.pf_member_listing_drafts from public, anon, authenticated, service_role;

create function public.member_request_listing(payload jsonb, listing_id uuid default null) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(false);
  l public.pf_member_listings;
  result uuid;
begin
  if m.role <> '중개보조원' then
    raise exception 'publish directly' using errcode = '22023';
  end if;
  -- Whether the office may publish today is checked again when someone approves.
  if $2 is not null then
    l := public.pf_lock_own_listing($2, m);
    if l.status not in ('active','paused') then raise exception 'listing closed' using errcode = '22023'; end if;
  end if;
  perform public.pf_check_listing_payload($1, m.office_id);
  perform pg_advisory_xact_lock(33084, hashtext(m.office_id::text));
  -- A corrected request replaces the same person's earlier one for that listing.
  if $2 is not null then
    update public.pf_member_listing_drafts d set status = 'withdrawn', decided_by = m.user_id, decided_at = clock_timestamp()
      where d.office_id = m.office_id and d.listing_id = $2 and d.requested_by = m.user_id and d.status = 'waiting';
  end if;
  if (select count(*) from public.pf_member_listing_drafts d where d.office_id = m.office_id and d.status = 'waiting') >= 30 then
    raise exception 'too many waiting requests' using errcode = 'P0001';
  end if;
  insert into public.pf_member_listing_drafts(office_id, listing_id, listing_updated_at, payload, requested_by)
    values (m.office_id, $2, l.updated_at, $1, m.user_id) returning id into result;
  return result;
end;
$$;

create function public.member_list_listing_requests() returns table(
  id uuid, listing_id uuid, status text, payload jsonb, current_listing jsonb, requested_name text, requested_at timestamptz,
  decided_name text, decided_at timestamptz, note text, mine boolean, stale boolean)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  return query
    select d.id, d.listing_id, d.status, d.payload,
      case when l.id is null then null else jsonb_build_object('title', l.title, 'transaction_type', l.transaction_type,
        'legal_display', l.legal_display, 'photo_paths', to_jsonb(l.photo_paths), 'co_brokerage', l.co_brokerage,
        'description', l.description) end,
      (select p.display_name from public.pf_office_members p where p.user_id = d.requested_by and p.office_id = d.office_id
        order by p.joined_at desc limit 1),
      d.requested_at,
      (select p.display_name from public.pf_office_members p where p.user_id = d.decided_by and p.office_id = d.office_id
        order by p.joined_at desc limit 1),
      d.decided_at, d.note, d.requested_by = m.user_id,
      d.status = 'waiting' and l.id is not null
        and (l.updated_at is distinct from d.listing_updated_at or l.status not in ('active','paused'))
    from public.pf_member_listing_drafts d left join public.pf_member_listings l on l.id = d.listing_id
    where d.office_id = m.office_id and (m.role <> '중개보조원' or d.requested_by = m.user_id)
      and d.status <> 'withdrawn'
      and (d.status = 'waiting' or d.decided_at > statement_timestamp() - interval '30 days')
    order by d.status <> 'waiting', d.requested_at desc
    limit 100;
end;
$$;

create function public.member_decide_listing_request(request_id uuid, approve boolean, note text default null) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  d public.pf_member_listing_drafts;
  l public.pf_member_listings;
  result uuid;
  why text := nullif(btrim($3), '');
begin
  select * into d from public.pf_member_listing_drafts r where r.id = $1 and r.office_id = m.office_id for update;
  if not found or d.status <> 'waiting' then raise exception 'request unavailable' using errcode = '22023'; end if;
  if $2 is null or char_length(why) > 300 or (not $2 and why is null) then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  if $2 then
    if d.listing_id is null then
      result := public.member_post_listing(d.payload);
    else
      l := public.pf_lock_own_listing(d.listing_id, m);
      if l.updated_at is distinct from d.listing_updated_at then
        raise exception 'listing changed since the request' using errcode = '55000';
      end if;
      perform public.member_update_listing(d.listing_id, d.payload);
      result := d.listing_id;
    end if;
  end if;
  update public.pf_member_listing_drafts r set status = case when $2 then 'approved' else 'declined' end,
    decided_by = m.user_id, decided_at = clock_timestamp(), note = why, result_listing_id = result where r.id = $1;
  return result;
end;
$$;

create function public.member_withdraw_listing_request(request_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  update public.pf_member_listing_drafts d set status = 'withdrawn', decided_by = m.user_id, decided_at = clock_timestamp()
    where d.id = $1 and d.office_id = m.office_id and d.requested_by = m.user_id and d.status = 'waiting';
  if not found then raise exception 'request unavailable' using errcode = '22023'; end if;
end;
$$;

-- Names and roles only. No account id, e-mail or phone leaves the database.
create function public.member_list_office_people() returns table(id uuid, display_name text, role text, joined_at timestamptz, me boolean)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare m public.pf_office_members := public.pf_my_membership(false);
begin
  return query select p.id, p.display_name, p.role, p.joined_at, p.user_id = m.user_id
    from public.pf_office_members p where p.office_id = m.office_id and p.removed_at is null
    order by array_position(array['대표','소속공인중개사','중개보조원'], p.role), p.joined_at;
end;
$$;

-- A 대표 can end a colleague's access the day they leave. Joining still goes through our role check.
create function public.member_remove_colleague(member_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  target public.pf_office_members;
begin
  if m.role <> '대표' then raise exception 'representative required' using errcode = '42501'; end if;
  select * into target from public.pf_office_members p where p.id = $1 and p.office_id = m.office_id and p.removed_at is null for update;
  if not found or target.user_id = m.user_id or target.role = '대표' then
    raise exception 'member unavailable' using errcode = '22023';
  end if;
  update public.pf_office_members p set removed_at = clock_timestamp(), removed_by = m.user_id where p.id = $1;
  update public.pf_member_listing_drafts d set status = 'withdrawn', decided_by = m.user_id, decided_at = clock_timestamp()
    where d.office_id = m.office_id and d.requested_by = target.user_id and d.status = 'waiting';
  insert into public.pf_office_events(office_id, actor_id, action, detail)
    values (m.office_id, m.user_id, 'member_remove', jsonb_build_object('role', target.role, 'reason', '사무소 대표가 내보냄'));
end;
$$;

do $$ declare f text; begin
  foreach f in array array['member_request_listing(jsonb,uuid)','member_list_listing_requests()',
    'member_decide_listing_request(uuid,boolean,text)','member_withdraw_listing_request(uuid)',
    'member_list_office_people()','member_remove_colleague(uuid)'] loop
    execute 'revoke all on function public.'||f||' from public, anon, authenticated, service_role';
    execute 'grant execute on function public.'||f||' to authenticated';
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
