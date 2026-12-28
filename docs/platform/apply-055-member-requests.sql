-- 055: let a signed-in member keep their own request-status links in "내 계정". Apply once after 053.
-- Only the link is stored. Its cancellation and expiry keep working, and nothing here returns contact details.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_request_status_links') is null or to_regclass('public.pf_members') is null
     or to_regprocedure('public.pf_request_status_payload(text,uuid)') is null then
    raise exception '055 prerequisite missing: apply 040 and 053 first';
  end if;
end $$;

create table public.pf_member_requests (
  user_id uuid not null references public.pf_members(user_id) on delete cascade,
  link_id uuid not null references public.pf_request_status_links(id) on delete cascade,
  saved_at timestamptz not null default clock_timestamp(),
  primary key (user_id, link_id)
);
create index pf_member_requests_link_idx on public.pf_member_requests(link_id);
alter table public.pf_member_requests enable row level security;
revoke all on table public.pf_member_requests from public,anon,authenticated,service_role;

-- Same rules as pf_request_status_read, for a link that is already known.
create function public.pf_member_request_payload(p_link uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare l public.pf_request_status_links; stamp timestamptz := statement_timestamp();
begin
  if not public.pf_request_status_enabled() then return null; end if;
  select x.* into l from public.pf_request_status_links x where x.id=p_link;
  if not found or l.cancelled_at is not null
     or (l.kind='owner' and l.owner_expires_at<=stamp) then return null; end if;
  if l.kind='seek' and not exists (select from public.pf_seek_requests r where r.id=l.seek_id
    and greatest(r.created_at,(select max(a.event_at) from public.pf_seek_audit a
      where a.request_id=r.id and a.event in ('new','contacted','searching','done')))>stamp-interval '180 days')
  then return null; end if;
  return public.pf_request_status_payload(l.kind,coalesce(l.seek_id,l.owner_id));
end;
$$;

create function public.member_save_request(p_token text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare target uuid;
begin
  perform 1 from public.pf_members where user_id=auth.uid() and deletion_requested_at is null for update;
  if not found then raise exception 'membership required' using errcode='42501'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
  select id into target from public.pf_request_status_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  if target is null or public.pf_member_request_payload(target) is null then return false; end if;
  if (select count(*) from public.pf_member_requests where user_id=auth.uid() and link_id<>target)>=50 then return false; end if;
  insert into public.pf_member_requests(user_id,link_id) values (auth.uid(),target) on conflict do nothing;
  return true;
end;
$$;

create function public.member_my_requests() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  if not exists (select from public.pf_members where user_id=auth.uid() and deletion_requested_at is null) then
    raise exception 'membership required' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(x.payload order by x.issued_at desc)
    from (select l.issued_at,public.pf_member_request_payload(l.id)||jsonb_build_object('link_id',l.id) payload
      from public.pf_member_requests m join public.pf_request_status_links l on l.id=m.link_id
      where m.user_id=auth.uid()) x where x.payload is not null),'[]'::jsonb);
end;
$$;

-- Only this account's connection goes; the request and its link stay as they are.
create function public.member_forget_request(p_link uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
begin
  if auth.uid() is null then raise exception 'membership required' using errcode='42501'; end if;
  delete from public.pf_member_requests where user_id=auth.uid() and link_id=p_link;
  return found;
end;
$$;

revoke all on function public.member_forget_request(uuid),public.pf_member_request_payload(uuid),public.member_save_request(text),public.member_my_requests()
  from public,anon,authenticated,service_role;
grant execute on function public.member_forget_request(uuid),public.member_save_request(text),public.member_my_requests() to authenticated;
commit;
