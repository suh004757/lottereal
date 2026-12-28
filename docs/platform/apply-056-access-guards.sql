-- 056: tighter access and abuse limits. Apply once after the member listing change.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Past versions of articles are for the server only; no page reads them.
drop policy if exists "Authenticated users can view revisions" on public.report_revisions;
revoke all on table public.report_revisions from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on table public.external_feeds from anon, authenticated;
alter function public.increment_report_view_count(text) set search_path = pg_catalog, public;

create function public.pf_limit_inquiries() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare stamp timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(33034, 56);
  new.created_at := stamp; -- A sender must not be able to date a request outside the window.
  if (select count(*) from public.inquiries i where i.phone = new.phone and i.created_at >= stamp - interval '1 hour') >= 5
     or (select count(*) from public.inquiries i where i.created_at >= stamp - interval '1 hour') >= 60 then
    raise exception 'inquiry limit reached' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.pf_limit_inquiries() from public,anon,authenticated,service_role;
create trigger inquiries_limit before insert on public.inquiries for each row execute function public.pf_limit_inquiries();

CREATE OR REPLACE FUNCTION public.pf_my_membership(for_posting boolean)
 RETURNS pf_office_members
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare m public.pf_office_members;
begin
  select * into m from public.pf_office_members where user_id = auth.uid() and removed_at is null;
  if auth.uid() is null or not found then raise exception 'office member required' using errcode = '42501'; end if;
  if exists (select from public.pf_members p where p.user_id=auth.uid() and p.deletion_requested_at is not null) then
    raise exception 'office member required' using errcode = '42501';
  end if;
  if for_posting and m.role = '중개보조원' then raise exception 'assistants cannot post' using errcode = '42501'; end if;
  return m;
end;
$function$;

CREATE OR REPLACE FUNCTION public.member_record_visit(listing_id uuid, visit jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  m public.pf_office_members := public.pf_my_membership(true);
  l public.pf_member_listings := public.pf_lock_own_listing($1, m);
begin
  if not exists (select from public.pf_offices o where o.id=m.office_id and o.status='active') then
    raise exception 'office unavailable' using errcode = '42501';
  end if;
  if not public.pf_valid_visit(visit) then raise exception 'visit evidence missing' using errcode = '22023'; end if;
  update public.pf_member_listings set member_visit = visit, updated_at = clock_timestamp() where id = $1;
  perform public.pf_log_listing($1, m.user_id, 'visit', 'member', null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_office_invite(token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  actor uuid := auth.uid();
  invite public.pf_office_invites;
begin
  if actor is not null and token ~ '^[0-9a-f]{48}$' then
    select i.* into invite from public.pf_office_invites i
      where i.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') for update;
    if found and invite.claimed_at is null and invite.expires_at > clock_timestamp()
      and exists(select from public.pf_offices o where o.id = invite.office_id and o.status not in ('left','suspended'))
      and not exists(select from public.pf_members p where p.user_id = actor and p.deletion_requested_at is not null)
      and not exists(select from public.pf_office_members m where m.user_id = actor and m.removed_at is null) then
      update public.pf_office_invites set claimed_by = actor, claimed_at = clock_timestamp() where id = invite.id;
      insert into public.pf_office_members(user_id, office_id, role, display_name, invite_id)
        values (actor, invite.office_id, invite.role, invite.display_name, invite.id);
      insert into public.pf_office_events(office_id, actor_id, action, detail)
        values (invite.office_id, actor, 'member_join', jsonb_build_object('role', invite.role));
      return invite.office_id;
    end if;
  end if;
  raise exception 'invalid_or_expired' using errcode = '22023';
end;
$function$;

alter table public.pf_listing_reports add column reporter_id uuid references public.pf_members(user_id) on delete set null;
create index pf_listing_reports_reporter_idx on public.pf_listing_reports(reporter_id, created_at) where reporter_id is not null;
create or replace function public.report_member_listing(listing_id uuid, kind text, note text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  l public.pf_member_listings;
  reporter uuid := (select p.user_id from public.pf_members p where p.user_id=auth.uid() and p.deletion_requested_at is null);
  stamp timestamptz := clock_timestamp();
begin
  if kind is null or kind not in ('거래완료','허위·과장','연락 안 됨','기타') or char_length(note) > 300 then
    raise exception 'invalid report' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('pf_listing_reports'));
  -- Anonymous volume must not use up the room for signed-in reporters.
  if (reporter is null and (select count(*) from public.pf_listing_reports r where r.reporter_id is null and r.created_at > stamp - interval '1 hour') >= 30)
     or (reporter is not null and (select count(*) from public.pf_listing_reports r where r.reporter_id = reporter and r.created_at > stamp - interval '24 hours') >= 3) then
    raise exception 'report limit reached' using errcode = 'P0001';
  end if;
  select * into l from public.pf_member_listings where id = $1 for update;
  if not found or l.status <> 'active' then raise exception 'listing unavailable' using errcode = '22023'; end if;
  if reporter is not null and exists (select from public.pf_listing_reports r
    where r.listing_id = $1 and r.reporter_id = reporter and r.created_at > stamp - interval '24 hours') then return; end if;
  insert into public.pf_listing_reports(listing_id, kind, note, reporter_id) values ($1, kind, nullif(btrim(note), ''), reporter);
  -- Someone accountable pauses at once. An anonymous report, or one against a listing staff
  -- checked and kept within 7 days, waits in the staff queue instead.
  if kind in ('거래완료','허위·과장') and reporter is not null
     and not exists (select from public.pf_listing_reports r where r.listing_id = $1 and r.status = 'kept' and r.resolved_at > stamp - interval '7 days') then
    update public.pf_member_listings set status = 'paused', status_source = 'report', status_reason = kind,
      status_changed_at = clock_timestamp(), updated_at = clock_timestamp() where id = $1;
    perform public.pf_log_listing($1, null, 'pause', 'report', kind);
  else
    perform public.pf_log_listing($1, null, 'report', 'report', kind);
  end if;
end;
$$;
commit;
