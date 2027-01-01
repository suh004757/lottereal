-- Apply after 085. Short notes that only 롯데부동산 admins read, kept with who wrote them and when. Nothing here reaches a public screen or an ad text.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null then raise exception '090 prerequisite missing'; end if;
  if to_regclass('public.pf_listing_notes') is not null then raise exception '090 already installed; reconcile manually'; end if;
end $$;
create table public.pf_listing_notes (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.property_listings(id),
  body text not null check (body = btrim(body) and char_length(body) between 1 and 500),
  written_by uuid not null,
  written_at timestamptz not null default clock_timestamp(),
  hidden_by uuid,
  hidden_at timestamptz,
  check ((hidden_by is null) = (hidden_at is null))
);
create index pf_listing_notes_shown on public.pf_listing_notes(listing_id, written_at desc) where hidden_at is null;
alter table public.pf_listing_notes enable row level security;
revoke all on public.pf_listing_notes from public, anon, authenticated, service_role;

create function public.pf_admin_listing_notes() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'listing_id',n.listing_id,'body',n.body,'at',n.written_at,'mine',n.written_by = actor,
      'by',coalesce(nullif(btrim(u.raw_user_meta_data->>'name'),''),nullif(btrim(u.raw_user_meta_data->>'full_name'),''))) order by n.written_at desc, n.id),'[]'::jsonb)
    from public.pf_listing_notes n left join auth.users u on u.id = n.written_by where n.hidden_at is null);
end $$;
create function public.pf_admin_listing_note_add(p_listing uuid, p_body text) returns uuid
language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pf_require_admin(); made uuid;
begin
  insert into public.pf_listing_notes(listing_id, body, written_by) values (p_listing, btrim(p_body, E' \t\r\n'), actor) returning id into made;
  return made;
end $$;
-- Hides the note and keeps the record.
create function public.pf_admin_listing_note_hide(p_note uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pf_require_admin();
begin
  update public.pf_listing_notes set hidden_by = actor, hidden_at = clock_timestamp() where id = p_note and hidden_at is null;
  return found;
end $$;
revoke all on function public.pf_admin_listing_notes(), public.pf_admin_listing_note_add(uuid,text), public.pf_admin_listing_note_hide(uuid) from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_listing_notes(), public.pf_admin_listing_note_add(uuid,text), public.pf_admin_listing_note_hide(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
