-- Apply after 062. Keep the customer switch off until verification is complete.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
create table if not exists public.building_register_settings (
  singleton boolean primary key default true check (singleton),
  customer_enabled boolean not null default false
);
insert into public.building_register_settings default values on conflict (singleton) do nothing;
create table if not exists public.building_register_continuations (
  ticket uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  remaining integer not null default 4 check (remaining between 0 and 4)
);
create index if not exists building_register_continuations_expires_at_idx on public.building_register_continuations(expires_at);
alter table public.building_register_settings enable row level security;
alter table public.building_register_continuations enable row level security;
revoke all on public.building_register_settings, public.building_register_continuations from public, anon, authenticated, service_role;
grant select, update on public.building_register_settings to service_role;

create or replace function public.building_register_access(p_user_id uuid, p_kind text, p_ticket uuid default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  stamp timestamptz := statement_timestamp();
  today date := (stamp at time zone 'Asia/Seoul')::date;
  actor_role text;
  max_daily integer;
  issued uuid;
  code text := 'allowed';
begin
  if p_kind is null or p_kind not in ('lookup','legacy','continue','upstream') then
    raise exception 'invalid building register counter' using errcode = '22023';
  end if;
  select case
    when u.raw_app_meta_data->>'role' = 'admin' then 'admin'
    when exists (select from public.pf_office_members m join public.pf_offices o on o.id=m.office_id
                 where m.user_id=u.id and m.removed_at is null and public.pf_office_open(o)) then 'office'
    when exists (select from public.pf_members p where p.user_id=u.id)
      and not exists (select from public.pf_office_members m where m.user_id=u.id and m.removed_at is null) then 'customer'
    end into actor_role
  from auth.users u where u.id=p_user_id and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= stamp)
    and not exists (select from public.pf_members p where p.user_id=u.id and p.deletion_requested_at is not null);
  if actor_role is null or (actor_role='customer' and p_kind='legacy') then
    code := 'forbidden';
  elsif actor_role='customer' and not coalesce((select customer_enabled from public.building_register_settings),false) then
    code := 'disabled';
  elsif actor_role='customer' and p_kind <> 'upstream' and exists
    (select from public.building_register_global_usage where seoul_day=today and used>=8000) then
    code := 'global_limit';
  elsif p_kind in ('lookup','legacy') then
    max_daily := case when actor_role='customer' then 10 else 200 end;
    insert into public.building_register_user_usage as usage values (today,p_user_id,1)
    on conflict (seoul_day,user_id) do update set used=usage.used+1 where usage.used<max_daily;
    if not found then
      code := 'user_limit';
    elsif p_kind='lookup' then
      -- Delete a bounded batch, without making simultaneous lookups wait on cleanup.
      delete from public.building_register_continuations where ticket in (
        select ticket from public.building_register_continuations where expires_at<=stamp
        order by expires_at limit 32 for update skip locked
      );
      insert into public.building_register_continuations(user_id,expires_at)
        values(p_user_id,stamp+interval '15 minutes') returning ticket into issued;
    end if;
  elsif p_kind='continue' then
    update public.building_register_continuations set remaining=remaining-1
    where ticket=p_ticket and user_id=p_user_id and expires_at>stamp and remaining>0;
    if not found then code := 'expired'; end if;
  else
    -- Serialize reservations at the cap. Staff remain allowed after the shared counter saturates.
    insert into public.building_register_global_usage as usage values(today,1)
    on conflict (seoul_day) do update set used=usage.used+1 where usage.used<8000;
    if not found and actor_role='customer' then code := 'global_limit'; end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('code',code,'role',actor_role,'ticket',issued));
end $$;

-- Only the public building facts are cached, never the user, ticket, or unit.
-- POST RPC takes parcel fields in the body, not in access-log URLs.
create or replace function public.building_register_title_cache(p_dong text,p_land text,p_bun text,p_ji text,p_buildings jsonb default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare result jsonb;
begin
  if p_buildings is null then
    select c.buildings into result from public.building_register_cache c
    where (c.bjdong_cd,c.plat_gb_cd,c.bun,c.ji)=(p_dong,p_land,p_bun,p_ji)
      and c.fetched_at > statement_timestamp()-interval '30 days';
    return result;
  end if;
  insert into public.building_register_cache as c(bjdong_cd,plat_gb_cd,bun,ji,buildings,fetched_at)
    values(p_dong,p_land,p_bun,p_ji,p_buildings,statement_timestamp())
  on conflict (bjdong_cd,plat_gb_cd,bun,ji) do update set buildings=excluded.buildings,fetched_at=excluded.fetched_at
  returning jsonb_build_object('fetched_at',c.fetched_at) into result;
  return result;
end $$;

update public.building_register_cache c set fetched_at=statement_timestamp()-interval '31 days'
where c.fetched_at > statement_timestamp()-interval '30 days'
  and exists (select from jsonb_array_elements(c.buildings) item where not (item ? 'structure'));

create or replace function public.building_register_title_snapshot(p_dong text,p_land text,p_bun text,p_ji text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('buildings',c.buildings,'fetched_at',c.fetched_at)
  from public.building_register_cache c
  where (c.bjdong_cd,c.plat_gb_cd,c.bun,c.ji)=(p_dong,p_land,p_bun,p_ji)
    and c.fetched_at > statement_timestamp()-interval '30 days';
$$;
revoke all on function public.building_register_access(uuid,text,uuid), public.building_register_title_cache(text,text,text,text,jsonb), public.building_register_title_snapshot(text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.building_register_access(uuid,text,uuid), public.building_register_title_cache(text,text,text,text,jsonb), public.building_register_title_snapshot(text,text,text,text) to service_role;
commit;
