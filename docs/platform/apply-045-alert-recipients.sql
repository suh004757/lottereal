-- 045: private alert-recipient connection state and least-privilege RPCs.
-- SQL Editor only. Apply once after M1; the second apply is rejected.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regprocedure('public.pf_require_admin()') is null
     or not exists (select from pg_catalog.pg_extension where extname = 'pgcrypto') then
    raise exception '045 prerequisite missing: apply M1 with pgcrypto first';
  end if;
  if to_regclass('public.pf_alert_recipients') is not null
     or to_regclass('public.pf_alert_work') is not null
     or to_regprocedure('public.admin_alert_list()') is not null
     or to_regprocedure('public.admin_alert_invite(text,text)') is not null
     or to_regprocedure('public.admin_alert_stop(text)') is not null
     or to_regprocedure('public.alert_submit(text,text)') is not null
     or to_regprocedure('public.alert_cleanup()') is not null
     or to_regprocedure('public.alert_next()') is not null
     or to_regprocedure('public.alert_finish(text,uuid,text,boolean)') is not null then
    raise exception '045 already or partially applied';
  end if;
end $$;

create table public.pf_alert_recipients (
  label text primary key check (label ~ '^[a-z0-9_]{1,20}$'),
  display_name text not null check (
    char_length(display_name) between 1 and 100
    and display_name = btrim(display_name)
    and display_name !~ '[[:cntrl:]]'
  ),
  status text not null check (status in ('invited','pending','active','disconnected','expired')),
  invite_hash bytea unique,
  invite_expires_at timestamptz,
  connected_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((invite_hash is null) = (invite_expires_at is null)),
  check (invite_hash is null or octet_length(invite_hash) = 32)
);

-- Work survives worker restarts. A recipient can have a removal and a later
-- connection queued together; alert_next always dispatches the removal first.
create table public.pf_alert_work (
  label text not null references public.pf_alert_recipients(label) on delete cascade,
  action text not null check (action in ('remove','connect')),
  generation uuid not null,
  code text,
  code_expires_at timestamptz,
  claim_until timestamptz,
  retry_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  primary key (label, action),
  check (action = 'connect' or (code is null and code_expires_at is null)),
  check ((code is null and code_expires_at is null) or (code is not null and code_expires_at is not null))
);
create index pf_alert_work_dispatch_idx
  on public.pf_alert_work (retry_at, action, label);

alter table public.pf_alert_recipients enable row level security;
alter table public.pf_alert_work enable row level security;
revoke all on table public.pf_alert_recipients, public.pf_alert_work
  from public, anon, authenticated, service_role;

create function public.admin_alert_list()
returns table (label text, name text, status text, connected_at timestamptz)
language plpgsql stable security definer
set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query
    select r.label, r.display_name,
      case when r.status = 'invited' and r.invite_expires_at <= statement_timestamp()
        then 'expired' else r.status end, r.connected_at
      from public.pf_alert_recipients r
     order by r.display_name, r.label;
end;
$$;

create function public.admin_alert_invite(p_name text, p_label text default null)
returns text language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  crypto_schema text;
  raw_invite text;
  target_label text;
  old_status text;
  now_at timestamptz := clock_timestamp();
begin
  perform public.pf_require_admin();
  select n.nspname into strict crypto_schema
    from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto';

  -- Cleanup and admin actions touch recipient/work rows in different orders.
  -- Serialize short mutating RPCs, never any external IO.
  perform pg_catalog.pg_advisory_xact_lock(4545, 1);
  now_at := clock_timestamp();

  execute format('select pg_catalog.encode(%I.gen_random_bytes(32), ''hex'')', crypto_schema)
    into raw_invite;

  if p_label is null then
    if p_name is null or char_length(btrim(p_name)) not between 1 and 100
       or p_name <> btrim(p_name) or p_name ~ '[[:cntrl:]]' then
      raise exception 'alert recipient unavailable' using errcode = '22023';
    end if;
    loop
      execute format('select pg_catalog.encode(%I.gen_random_bytes(10), ''hex'')', crypto_schema)
        into target_label;
      exit when not exists (
        select from public.pf_alert_recipients r where r.label = target_label
      );
    end loop;
    insert into public.pf_alert_recipients(
      label, display_name, status, invite_hash, invite_expires_at, updated_at
    ) values (
      target_label, p_name, 'invited',
      pg_catalog.sha256(pg_catalog.convert_to(raw_invite, 'UTF8')),
      now_at + interval '24 hours', now_at
    );
  else
    if p_label !~ '^[a-z0-9_]{1,20}$' then
      raise exception 'alert recipient unavailable' using errcode = '22023';
    end if;
    select r.status into old_status
      from public.pf_alert_recipients r
     where r.label = p_label
     for update;
    if not found then
      raise exception 'alert recipient unavailable' using errcode = '22023';
    end if;
    target_label := p_label;

    -- Supersede any unconsumed connection. Reconnecting an existing label first
    -- performs a durable remote removal, while retaining its original name.
    delete from public.pf_alert_work w
     where w.label = target_label and w.action = 'connect';
    insert into public.pf_alert_work(label, action, generation, retry_at)
      values (target_label, 'remove', pg_catalog.gen_random_uuid(), now_at)
    on conflict (label, action) do update
      set generation = excluded.generation,
          code = null,
          code_expires_at = null,
          claim_until = null,
          retry_at = excluded.retry_at,
          created_at = now_at;

    update public.pf_alert_recipients
       set status = 'invited',
           invite_hash = pg_catalog.sha256(pg_catalog.convert_to(raw_invite, 'UTF8')),
           invite_expires_at = now_at + interval '24 hours',
           updated_at = now_at
     where label = target_label;
  end if;

  return raw_invite;
end;
$$;

create function public.admin_alert_stop(p_label text)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  now_at timestamptz := clock_timestamp();
begin
  perform public.pf_require_admin();
  if p_label is null or p_label !~ '^[a-z0-9_]{1,20}$' then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(4545, 1);

  perform 1 from public.pf_alert_recipients r where r.label = p_label for update;
  if not found then return false; end if;

  delete from public.pf_alert_work w
   where w.label = p_label and w.action = 'connect';
  insert into public.pf_alert_work(label, action, generation, retry_at)
    values (p_label, 'remove', pg_catalog.gen_random_uuid(), now_at)
  on conflict (label, action) do update
    set generation = excluded.generation,
        code = null,
        code_expires_at = null,
        claim_until = null,
        retry_at = excluded.retry_at,
        created_at = now_at;
  update public.pf_alert_recipients
     set status = 'disconnected', invite_hash = null, invite_expires_at = null,
         updated_at = now_at
   where label = p_label;
  return true;
end;
$$;

create function public.alert_submit(p_invite text, p_code text)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  recipient_label text;
  now_at timestamptz := clock_timestamp();
begin
  -- All malformed, unknown, reused, and expired invitations deliberately return
  -- the same value. The row lock makes exactly one concurrent submission win.
  if p_invite is null or p_invite !~ '^[0-9a-f]{64}$'
     or p_code is null or char_length(p_code) not between 1 and 2048
     or p_code ~ '[[:cntrl:]]' then
    return false;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(4545, 1);
  now_at := clock_timestamp();
  select r.label into recipient_label
    from public.pf_alert_recipients r
   where r.invite_hash = pg_catalog.sha256(pg_catalog.convert_to(p_invite, 'UTF8'))
   for update;
  if not found then return false; end if;
  if not exists (
    select from public.pf_alert_recipients r
     where r.label = recipient_label
       and r.status = 'invited'
       and r.invite_expires_at > now_at
  ) then
    return false;
  end if;

  update public.pf_alert_recipients
     set status = 'pending', invite_hash = null, invite_expires_at = null,
         updated_at = now_at
   where label = recipient_label;
  insert into public.pf_alert_work(
    label, action, generation, code, code_expires_at, retry_at, created_at
  ) values (
    recipient_label, 'connect', pg_catalog.gen_random_uuid(), p_code,
    now_at + interval '8 minutes', now_at, now_at
  )
  on conflict (label, action) do update
    set generation = excluded.generation,
        code = excluded.code,
        code_expires_at = excluded.code_expires_at,
        claim_until = null,
        retry_at = excluded.retry_at,
        created_at = excluded.created_at;
  return true;
end;
$$;

create function public.alert_cleanup()
returns integer language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  now_at timestamptz := clock_timestamp();
  changed integer := 0;
  n integer;
begin
  -- Expire unused invitation capabilities.
  perform pg_catalog.pg_advisory_xact_lock(4545, 1);
  now_at := clock_timestamp();
  update public.pf_alert_recipients
     set status = 'expired', invite_hash = null, invite_expires_at = null,
         updated_at = now_at
   where status = 'invited' and invite_expires_at <= now_at;
  get diagnostics n = row_count; changed := changed + n;

  -- An unclaimed one-time code can simply expire: no remote connection ran.
  with gone as (
    delete from public.pf_alert_work w
     where w.action = 'connect' and w.code is not null
       and w.code_expires_at <= now_at
    returning w.label
  )
  update public.pf_alert_recipients r
     set status = 'expired', updated_at = now_at
   where r.label in (select g.label from gone g);
  get diagnostics n = row_count; changed := changed + n;

  -- A claimed code was erased on dispatch. If its lease dies, assume the remote
  -- side may have connected and require a durable removal before any reconnect.
  with abandoned as (
    delete from public.pf_alert_work w
     where w.action = 'connect' and w.code is null
       and w.claim_until <= now_at
    returning w.label
  ), queued as (
    insert into public.pf_alert_work(label, action, generation, retry_at, created_at)
      select a.label, 'remove', pg_catalog.gen_random_uuid(), now_at, now_at
        from abandoned a
    on conflict (label, action) do update
      set generation = excluded.generation,
          claim_until = null,
          retry_at = excluded.retry_at,
          created_at = excluded.created_at
    returning label
  )
  update public.pf_alert_recipients r
     set status = 'disconnected', updated_at = now_at
   where r.label in (select q.label from queued q);
  get diagnostics n = row_count; changed := changed + n;

  -- Removal carries no secret and is safe to retry after a dead lease.
  update public.pf_alert_work
     set claim_until = null, retry_at = now_at
   where action = 'remove' and claim_until <= now_at;
  get diagnostics n = row_count; changed := changed + n;
  return changed;
end;
$$;

create function public.alert_next()
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  job public.pf_alert_work%rowtype;
  raw_code text;
  now_at timestamptz;
begin
  perform public.alert_cleanup();
  now_at := clock_timestamp();

  select w.* into job
    from public.pf_alert_work w
   where w.retry_at <= now_at
     and w.claim_until is null
     and (
       w.action = 'remove'
       or (
         w.action = 'connect' and w.code is not null
         and w.code_expires_at > now_at
         and not exists (
           select from public.pf_alert_work removal
            where removal.label = w.label and removal.action = 'remove'
         )
       )
     )
   order by case when w.action = 'remove' then 0 else 1 end,
            w.retry_at, w.created_at, w.label
   for update of w skip locked
   limit 1;
  if not found then return null; end if;

  raw_code := job.code;
  update public.pf_alert_work
     set claim_until = now_at + interval '2 minutes',
         code = case when job.action = 'connect' then null else code end,
         code_expires_at = case when job.action = 'connect' then null else code_expires_at end
   where label = job.label and action = job.action and generation = job.generation;

  return pg_catalog.jsonb_build_object(
    'label', job.label,
    'generation', job.generation,
    'action', job.action,
    'code', raw_code
  );
end;
$$;

create function public.alert_finish(
  p_label text, p_generation uuid, p_action text, p_success boolean
)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public, auth as $$
declare
  job public.pf_alert_work%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  if p_action not in ('remove','connect') or p_generation is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(4545, 1);
  select w.* into job
    from public.pf_alert_work w
   where w.label = p_label and w.action = p_action
   for update;
  if not found or job.generation <> p_generation or job.claim_until is null then
    return false;
  end if;

  if not p_success then
    if p_action = 'remove' then
      update public.pf_alert_work
         set claim_until = null, retry_at = now_at + interval '30 seconds'
       where label = p_label and action = 'remove';
    else
      delete from public.pf_alert_work
       where label = p_label and action = 'connect';
      insert into public.pf_alert_work(label, action, generation, retry_at, created_at)
        values (p_label, 'remove', pg_catalog.gen_random_uuid(),
                now_at + interval '30 seconds', now_at)
      on conflict (label, action) do update
        set generation = excluded.generation,
            claim_until = null,
            retry_at = excluded.retry_at,
            created_at = excluded.created_at;
      update public.pf_alert_recipients
         set status = 'disconnected', updated_at = now_at
       where label = p_label;
    end if;
    return true;
  end if;

  delete from public.pf_alert_work
   where label = p_label and action = p_action and generation = p_generation;
  if p_action = 'connect' then
    update public.pf_alert_recipients
       set status = 'active', connected_at = now_at, updated_at = now_at
     where label = p_label;
  else
    update public.pf_alert_recipients r
       set status = case
             when exists (select from public.pf_alert_work w
                           where w.label = r.label and w.action = 'connect') then 'pending'
             when r.invite_hash is not null then 'invited'
             else 'disconnected'
           end,
           connected_at = null,
           updated_at = now_at
     where r.label = p_label;
  end if;
  return true;
end;
$$;

revoke all on function public.admin_alert_list(),
  public.admin_alert_invite(text,text), public.admin_alert_stop(text),
  public.alert_submit(text,text), public.alert_cleanup(), public.alert_next(),
  public.alert_finish(text,uuid,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_alert_list(),
  public.admin_alert_invite(text,text), public.admin_alert_stop(text)
  to authenticated;
grant execute on function public.alert_submit(text,text) to anon;
grant execute on function public.alert_cleanup(), public.alert_next(),
  public.alert_finish(text,uuid,text,boolean)
  to service_role;

commit;
