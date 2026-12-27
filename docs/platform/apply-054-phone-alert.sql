-- 054: private phone alerts. Apply after 053; disabled by default.
begin;
set local statement_timeout = '30s';
do $$ begin
  if to_regprocedure('public.pf_request_status_read(text)') is null
     or to_regprocedure('public.admin_alert_stop(text)') is null then
    raise exception '054 prerequisite missing';
  end if;
  if to_regclass('public.pf_phone_config') is not null
     or to_regclass('public.pf_phone_devices') is not null
     or to_regclass('public.pf_phone_links') is not null then
    raise exception '054 already or partially applied';
  end if;
end $$;

create table public.pf_phone_config (
  singleton boolean primary key check (singleton), enabled boolean not null default false
);
insert into public.pf_phone_config(singleton) values (true);
create table public.pf_phone_links (
  label text primary key references public.pf_alert_recipients on delete cascade,
  token_hash bytea unique not null, code_hash bytea unique not null,
  expires_at timestamptz not null
);
create function public.pf_phone_endpoint_ok(p_endpoint text) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select length(p_endpoint) <= 4096 and p_endpoint collate "C" ~
    '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+(push[.]apple[.]com|notify[.]windows[.]com))(:443)?/[!-~]*$'
    and p_endpoint !~ '[#\\]';
$$;
create table public.pf_phone_devices (
  id uuid primary key default gen_random_uuid(),
  label text not null references public.pf_alert_recipients on delete cascade,
  secret_hash bytea unique not null,
  endpoint text not null check (public.pf_phone_endpoint_ok(endpoint)),
  p256dh text not null, auth text not null,
  registered_at timestamptz not null default clock_timestamp(),
  cursor_at timestamptz not null,
  last_success_at timestamptz, disabled_at timestamptz,
  test_requested_at timestamptz not null default clock_timestamp(),
  test_due boolean not null default true,
  intro_initialized boolean not null default false
);
create unique index pf_phone_active_endpoint on public.pf_phone_devices(endpoint) where disabled_at is null;
create index pf_phone_active_label on public.pf_phone_devices(label) where disabled_at is null;
create table public.pf_phone_intro_seen (
  device_id uuid references public.pf_phone_devices on delete cascade,
  digest bytea not null, primary key (device_id,digest)
);

alter table public.pf_phone_config enable row level security;
alter table public.pf_phone_links enable row level security;
alter table public.pf_phone_devices enable row level security;
alter table public.pf_phone_intro_seen enable row level security;
revoke all on public.pf_phone_config, public.pf_phone_links, public.pf_phone_devices,
  public.pf_phone_intro_seen from public, anon, authenticated, service_role;

create function public.pf_phone_random(p_bytes int) returns bytea
language plpgsql volatile set search_path = pg_catalog as $$
declare ns text; result bytea;
begin
  select n.nspname into strict ns from pg_extension e join pg_namespace n on n.oid=e.extnamespace
    where e.extname='pgcrypto';
  execute format('select %I.gen_random_bytes($1)', ns) into result using p_bytes;
  return result;
end $$;

create function public.pf_phone_admin_status()
returns table(label text, active_count bigint, enabled boolean)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  perform public.pf_require_admin();
  return query select r.label, count(d.id), c.enabled
    from public.pf_alert_recipients r cross join public.pf_phone_config c
    left join public.pf_phone_devices d on d.label=r.label and d.disabled_at is null
    group by r.label, c.enabled;
end $$;

create function public.pf_phone_admin_link(p_label text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  token text; code text; random_bytes bytea; i int;
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
begin
  perform public.pf_require_admin();
  perform pg_advisory_xact_lock(4545,1);
  if not exists (select from public.pf_phone_config where enabled)
     or not exists (select from public.pf_alert_recipients where label=p_label) then return null; end if;
  delete from public.pf_phone_links where expires_at <= clock_timestamp() or label=p_label;
  token := encode(public.pf_phone_random(32),'hex');
  loop
    random_bytes := public.pf_phone_random(12);
    code := '';
    for i in 0..11 loop
      code := code || substr(alphabet, 1 + (get_byte(random_bytes,i) & 31), 1);
    end loop;
    exit when not exists (select from public.pf_phone_links where code_hash=sha256(convert_to(code,'UTF8')));
  end loop;
  insert into public.pf_phone_links values (p_label, sha256(convert_to(token,'UTF8')),
    sha256(convert_to(code,'UTF8')), clock_timestamp() + interval '24 hours');
  return jsonb_build_object('token',token,'code',code);
end $$;

create function public.pf_phone_disable_label(p_label text) returns void
language plpgsql set search_path = pg_catalog, public as $$
begin
  delete from public.pf_phone_links where label=p_label;
  update public.pf_phone_devices set disabled_at=clock_timestamp(), test_due=false
    where label=p_label and disabled_at is null;
end $$;

create function public.pf_phone_admin_disable(p_label text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform public.pf_require_admin();
  perform pg_advisory_xact_lock(4545,1);
  if not exists (select from public.pf_alert_recipients where label=p_label) then return false; end if;
  perform public.pf_phone_disable_label(p_label);
  return true;
end $$;

-- Only an explicit stop clears the invite as part of this transition. Automatic
-- connection loss does not write the invite columns; reconnect is 'invited'.
create function public.pf_phone_on_stop() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  perform public.pf_phone_disable_label(new.label);
  return null;
end $$;
create trigger pf_phone_on_stop after update of invite_hash on public.pf_alert_recipients
  for each row when (new.status = 'disconnected' and new.invite_hash is null)
  execute function public.pf_phone_on_stop();

create function public.pf_phone_register(p_credential text, p_endpoint text, p_p256dh text, p_auth text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare link public.pf_phone_links; secret text; hashed bytea; fence timestamptz; device uuid;
begin
  if p_credential is null or length(p_credential) not in (12,64)
     or public.pf_phone_endpoint_ok(p_endpoint) is distinct from true
     or p_p256dh is null or p_p256dh collate "C" !~ '^B[A-Za-z0-9_-]{85}[AEIMQUYcgkosw048]$'
     or p_auth is null or p_auth collate "C" !~ '^[A-Za-z0-9_-]{21}[AQgw]$' then return null; end if;
  hashed := sha256(convert_to(p_credential,'UTF8'));
  -- Reject guesses without serializing the worker or other valid registrations.
  if not exists (select from public.pf_phone_links l where l.expires_at > clock_timestamp()
      and (l.token_hash=hashed or l.code_hash=hashed)) then return null; end if;
  perform pg_advisory_xact_lock(4545,1);
  if not exists (select from public.pf_phone_config where enabled) then return null; end if;
  select * into link from public.pf_phone_links l where l.expires_at > clock_timestamp()
    and (l.token_hash=hashed or l.code_hash=hashed);
  if not found then return null; end if;
  select id into device from public.pf_phone_devices where endpoint=p_endpoint and disabled_at is null;
  if device is not null and not exists (select from public.pf_phone_devices
      where id=device and label=link.label and p256dh=p_p256dh and auth=p_auth) then return null; end if;
  if device is null and (select count(*) from public.pf_phone_devices
      where label=link.label and disabled_at is null) >= 5 then return null; end if;
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp=greatest(clock_timestamp(),last_stamp + interval '1 microsecond')
    where singleton returning last_stamp into strict fence;
  secret := encode(public.pf_phone_random(32),'hex');
  if device is not null then
    update public.pf_phone_devices set disabled_at=clock_timestamp(), test_due=false where id=device;
  end if;
  insert into public.pf_phone_devices(label,secret_hash,endpoint,p256dh,auth,cursor_at)
    values (link.label,sha256(convert_to(secret,'UTF8')),p_endpoint,p_p256dh,p_auth,fence);
  delete from public.pf_phone_links where label=link.label;
  return jsonb_build_object('device_token',secret);
end $$;

create function public.pf_phone_device(p_device_token text,p_action text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare hashed bytea; device public.pf_phone_devices; enabled boolean; now_at timestamptz;
begin
  if p_device_token is null or p_device_token collate "C" !~ '^[a-f0-9]{64}$'
     or p_action is null or p_action not in ('status','test','disable') then
    return jsonb_build_object('active',false);
  end if;
  hashed := sha256(convert_to(p_device_token,'UTF8'));
  if p_action='status' then
    return jsonb_build_object('active',exists(select from public.pf_phone_devices
      where secret_hash=hashed and disabled_at is null));
  end if;
  select * into device from public.pf_phone_devices
    where secret_hash=hashed and disabled_at is null for update;
  if not found then return jsonb_build_object('active',false); end if;
  now_at := clock_timestamp();
  if p_action='disable' then
    update public.pf_phone_devices set disabled_at=now_at,test_due=false where id=device.id;
    return jsonb_build_object('active',false);
  end if;
  select c.enabled into enabled from public.pf_phone_config c where singleton;
  if not coalesce(enabled,false) or device.test_requested_at > now_at - interval '1 minute' or device.test_due then
    return jsonb_build_object('active',true,'queued',false);
  end if;
  update public.pf_phone_devices set test_requested_at=now_at,test_due=true where id=device.id;
  return jsonb_build_object('active',true,'queued',true);
end $$;

-- Reserve before network delivery: ambiguous timeouts must not ring again.
-- Registration fences and this scan use the existing event clock but never a Kakao cursor.
create function public.pf_phone_claim(p_intros jsonb default null)
returns table(id uuid,label text,endpoint text,p256dh text,auth text,counts jsonb,test_due boolean)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare fence timestamptz; d public.pf_phone_devices; intro_count bigint; activity boolean;
begin
  perform pg_advisory_xact_lock(4545,1);
  if not exists (select from public.pf_phone_config where enabled)
     or not exists (select from public.pf_phone_devices x where x.disabled_at is null) then return; end if;
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp=greatest(clock_timestamp(),last_stamp + interval '1 microsecond')
    where singleton returning last_stamp into strict fence;
  for d in select x.* from public.pf_phone_devices x where x.disabled_at is null
      order by x.id for update loop
    select coalesce(jsonb_object_agg(event_kind,n),'{}'::jsonb) into counts from (
      select e.event_kind,count(*) n from public.pf_request_watch_events e
       where e.event_at > d.cursor_at and e.event_at <= fence
         and (e.source_id is null or case e.event_kind
           when 'listing_request' then exists(select from public.pf_listing_requests r where r.id=e.source_id and r.status in ('new','reviewing'))
           when 'seek_request' then exists(select from public.pf_seek_requests r where r.id=e.source_id and r.status = 'new')
           when 'site_inquiry' then exists(select from public.inquiries r where r.id=e.source_id and r.status='unread')
           when 'member_withdrawal' then exists(select from public.pf_members r where r.user_id=e.source_id and r.deletion_requested_at is not null)
             and not exists(select from public.pf_request_watch_events r where r.event_kind=e.event_kind and r.source_id=e.source_id and r.event_at>e.event_at)
         end)
       group by e.event_kind
    ) grouped;
    if p_intros is not null then
      insert into public.pf_phone_intro_seen(device_id,digest)
        select d.id,decode(v,'hex') from jsonb_array_elements_text(p_intros) j(v)
        where v collate "C" ~ '^[a-f0-9]{64}$' on conflict do nothing;
      get diagnostics intro_count = row_count;
      if d.intro_initialized and intro_count > 0 then
        counts := counts || jsonb_build_object('match_intro',intro_count);
      end if;
    end if;
    activity := counts <> '{}'::jsonb;
    test_due := d.test_due and not activity;
    update public.pf_phone_devices x set cursor_at=fence,
      test_due=x.test_due and not (d.test_due and not activity),
      intro_initialized=x.intro_initialized or p_intros is not null where x.id=d.id;
    if activity or test_due then
      id:=d.id; label:=d.label; endpoint:=d.endpoint; p256dh:=d.p256dh; auth:=d.auth;
      return next;
    end if;
  end loop;
end $$;

create function public.pf_phone_ready(p_id uuid default null) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists(select from public.pf_phone_config where enabled)
     and exists(select from public.pf_phone_devices where disabled_at is null and (p_id is null or id=p_id));
$$;

create function public.pf_phone_result(p_id uuid,p_status int) returns void
language sql security definer set search_path = pg_catalog, public as $$
  update public.pf_phone_devices set
    last_success_at=case when p_status between 200 and 299 then clock_timestamp() else last_success_at end,
    disabled_at=case when p_status in (404,410) then clock_timestamp() else disabled_at end,
    test_due=test_due and p_status not in (404,410)
  where id=p_id and disabled_at is null and (p_status between 200 and 299 or p_status in (404,410));
$$;

revoke all on function public.pf_phone_endpoint_ok(text), public.pf_phone_random(int),
  public.pf_phone_admin_status(), public.pf_phone_admin_link(text), public.pf_phone_admin_disable(text),
  public.pf_phone_disable_label(text), public.pf_phone_on_stop(), public.pf_phone_register(text,text,text,text),
  public.pf_phone_device(text,text), public.pf_phone_claim(jsonb), public.pf_phone_ready(uuid), public.pf_phone_result(uuid,int)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_phone_admin_status(), public.pf_phone_admin_link(text),
  public.pf_phone_admin_disable(text) to authenticated;
grant execute on function public.pf_phone_register(text,text,text,text), public.pf_phone_device(text,text)
  to anon, authenticated;
grant execute on function public.pf_phone_claim(jsonb), public.pf_phone_ready(uuid), public.pf_phone_result(uuid,int) to service_role;
commit;
