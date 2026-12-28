begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table public.pf_request_status_config add column if not exists checkpoint_enabled boolean not null default false;

create table if not exists public.pf_request_checkpoints (
  seek_id uuid unique references public.pf_seek_requests(id) on delete cascade,
  owner_id uuid unique references public.pf_listing_requests(id) on delete cascade,
  result text not null check (result in ('conditions_checked','no_match','reviewing_matches','details_checked','waiting_documents','checking_terms')),
  next_on date not null check (isfinite(next_on)),
  check ((seek_id is null) <> (owner_id is null))
);
alter table public.pf_request_checkpoints enable row level security;
alter table public.pf_request_checkpoints force row level security;
revoke all on public.pf_request_checkpoints from public, anon, authenticated, service_role;

create or replace function public.pf_request_checkpoint_enabled() returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select enabled and checkpoint_enabled from public.pf_request_status_config where singleton),false);
$$;

-- Keep the existing payload and its callers' link, expiry and ownership checks.
do $$ begin
  if to_regprocedure('public.pf_request_status_payload_053(text,uuid)') is null then
    alter function public.pf_request_status_payload(text,uuid) rename to pf_request_status_payload_053;
  end if;
end $$;
create or replace function public.pf_request_status_payload(p_kind text,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare payload jsonb := public.pf_request_status_payload_053(p_kind,p_id); checkpoint jsonb;
begin
  if payload is null or payload->>'status' in ('done','published','rejected') or not public.pf_request_checkpoint_enabled()
    then return payload; end if;
  select jsonb_build_object('result',c.result,'next_on',c.next_on) into checkpoint
    from public.pf_request_checkpoints c
   where (p_kind='seek' and c.seek_id=p_id) or (p_kind='owner' and c.owner_id=p_id);
  if checkpoint is null then return payload; end if;
  return payload || jsonb_build_object('checkpoint',checkpoint);
end;
$$;

create or replace function public.pf_admin_request_checkpoint_queue() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  if not public.pf_request_checkpoint_enabled() then return null; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by coalesce(x.next_on,(x.created_at at time zone 'Asia/Seoul')::date),x.created_at,x.id) from (
    select * from (
      select 'seek'::text kind,r.id,r.created_at,r.places[1] place,r.transaction_type,c.result,c.next_on
        from public.pf_seek_requests r left join public.pf_request_checkpoints c on c.seek_id=r.id
       where r.status in ('new','contacted','searching') and r.phone is not null
      union all
      select 'owner'::text,r.id,r.created_at,r.district,r.transaction_type,c.result,c.next_on
        from public.pf_listing_requests r left join public.pf_request_checkpoints c on c.owner_id=r.id
       where r.status in ('new','reviewing') and r.owner_phone is not null and r.created_at > statement_timestamp()-interval '30 days'
    ) candidates order by coalesce(next_on,(created_at at time zone 'Asia/Seoul')::date),created_at,id limit 25
  ) x),'[]'::jsonb);
end;
$$;

create or replace function public.pf_admin_request_checkpoint_save(p_kind text,p_id uuid,p_result text,p_next_on date) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  perform public.pf_require_admin();
  if not public.pf_request_checkpoint_enabled() then raise exception 'checkpoint unavailable' using errcode='55000'; end if;
  if p_id is null or p_result is null or p_next_on is null or p_next_on not between today and today+30 then
    raise exception 'invalid checkpoint' using errcode='22023'; end if;
  if p_kind='seek' and p_result in ('conditions_checked','no_match','reviewing_matches') then
    perform from public.pf_seek_requests where id=p_id and status in ('new','contacted','searching') and phone is not null for update;
    if not found then return false; end if;
    insert into public.pf_request_checkpoints(seek_id,result,next_on) values(p_id,p_result,p_next_on)
    on conflict(seek_id) do update set result=excluded.result,next_on=excluded.next_on;
  elsif p_kind='owner' and p_result in ('details_checked','waiting_documents','checking_terms') then
    perform from public.pf_listing_requests where id=p_id and status in ('new','reviewing') and owner_phone is not null
      and created_at > statement_timestamp()-interval '30 days' for update;
    if not found then return false; end if;
    insert into public.pf_request_checkpoints(owner_id,result,next_on) values(p_id,p_result,p_next_on)
    on conflict(owner_id) do update set result=excluded.result,next_on=excluded.next_on;
  else raise exception 'invalid checkpoint' using errcode='22023';
  end if;
  return true;
end;
$$;

revoke all on function public.pf_request_checkpoint_enabled(),public.pf_request_status_payload(text,uuid),
  public.pf_admin_request_checkpoint_queue(), public.pf_admin_request_checkpoint_save(text,uuid,text,date)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_request_checkpoint_queue(), public.pf_admin_request_checkpoint_save(text,uuid,text,date) to authenticated;
commit;
