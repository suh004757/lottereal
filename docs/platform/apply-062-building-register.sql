-- 062: private title cache and daily lookup limits. No unit data.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

create table public.building_register_cache (
  bjdong_cd text not null check (bjdong_cd in ('10100','10200','10300','10400','10500','10600','10700','10800','10900','11100','11200','11300','11400')),
  plat_gb_cd text not null check (plat_gb_cd in ('0','1')),
  bun text not null check (bun ~ '^[0-9]{4}$' and bun <> '0000'),
  ji text not null check (ji ~ '^[0-9]{4}$'),
  buildings jsonb not null check (jsonb_typeof(buildings) = 'array'),
  fetched_at timestamptz not null default clock_timestamp(),
  primary key (bjdong_cd, plat_gb_cd, bun, ji)
);
create table public.building_register_user_usage (
  seoul_day date not null,
  user_id uuid not null,
  used integer not null check (used between 0 and 200),
  primary key (seoul_day, user_id)
);
create table public.building_register_global_usage (
  seoul_day date primary key,
  used integer not null check (used between 0 and 8000)
);

alter table public.building_register_cache enable row level security;
alter table public.building_register_user_usage enable row level security;
alter table public.building_register_global_usage enable row level security;
revoke all on table public.building_register_cache, public.building_register_user_usage,
  public.building_register_global_usage from public, anon, authenticated, service_role;
grant select, insert, update on public.building_register_cache to service_role;

-- ON CONFLICT locks the single counter row and checks its current value while holding the lock.
-- Each transaction takes at most one counter lock: cache hits never lock the global row.
create function public.building_register_take_quota(p_user_id uuid, p_kind text) returns text
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  daily_limit integer := 0;
begin
  if p_kind is null or p_kind not in ('lookup','upstream') then
    raise exception 'invalid building register counter' using errcode = '22023';
  end if;
  -- The actor is verified by Auth at the Edge. Read current role data rather than trusting a claim from the client.
  if exists (select from auth.users u where u.id = p_user_id and
    (u.raw_app_meta_data->>'role' = 'admin' or exists (
      select from public.pf_office_members m join public.pf_offices o on o.id = m.office_id
      where m.user_id = u.id and m.removed_at is null and public.pf_office_open(o)
    ))) then
    daily_limit := 200;
  end if;
  if daily_limit = 0 then return 'forbidden'; end if;

  if p_kind = 'lookup' then
    insert into public.building_register_user_usage as usage (seoul_day, user_id, used) values (today, p_user_id, 1)
    on conflict (seoul_day, user_id) do update set used = usage.used + 1 where usage.used < daily_limit;
    if not found then return 'user_limit'; end if;
  else
    insert into public.building_register_global_usage as usage (seoul_day, used) values (today, 1)
    on conflict (seoul_day) do update set used = usage.used + 1 where usage.used < 8000;
    if not found then return 'global_limit'; end if;
  end if;
  return 'allowed';
end;
$$;
revoke all on function public.building_register_take_quota(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.building_register_take_quota(uuid,text) to service_role;
commit;
