-- Run after apply-045-alert-recipients.sql. All synthetic rows are rolled back.
-- The companion verify-045-alert-recipients-concurrency.md covers real two-session locks.
begin;
set local statement_timeout = '30s';

-- Object shape, private storage, and exact RPC grants.
do $$
declare
  admin_fns regprocedure[] := array[
    'public.admin_alert_list()'::regprocedure,
    'public.admin_alert_invite(text,text)'::regprocedure,
    'public.admin_alert_stop(text)'::regprocedure
  ];
  worker_fns regprocedure[] := array[
    'public.alert_cleanup()'::regprocedure,
    'public.alert_next()'::regprocedure,
    'public.alert_finish(text,uuid,text,boolean)'::regprocedure
  ];
  fn regprocedure;
begin
  if has_table_privilege('anon', 'public.pf_alert_recipients', 'select')
     or has_table_privilege('authenticated', 'public.pf_alert_recipients', 'select')
     or has_table_privilege('service_role', 'public.pf_alert_recipients', 'select')
     or has_table_privilege('anon', 'public.pf_alert_work', 'select')
     or has_table_privilege('authenticated', 'public.pf_alert_work', 'select')
     or has_table_privilege('service_role', 'public.pf_alert_work', 'select') then
    raise exception '045 private table grant leaked';
  end if;

  foreach fn in array admin_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or not has_function_privilege('authenticated', fn, 'execute')
       or has_function_privilege('service_role', fn, 'execute') then
      raise exception '045 admin RPC grants differ: %', fn;
    end if;
  end loop;
  if not has_function_privilege('anon', 'public.alert_submit(text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.alert_submit(text,text)', 'execute')
     or has_function_privilege('service_role', 'public.alert_submit(text,text)', 'execute') then
    raise exception '045 submit RPC grants differ';
  end if;
  foreach fn in array worker_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute')
       or not has_function_privilege('service_role', fn, 'execute') then
      raise exception '045 worker RPC grants differ: %', fn;
    end if;
  end loop;

  if exists (
       select from pg_catalog.pg_attribute a
        where a.attrelid in ('public.pf_alert_recipients'::regclass,
                             'public.pf_alert_work'::regclass)
          and a.attnum > 0 and not a.attisdropped
          and a.attname in ('invite','raw_invite','invite_token','token')
     ) then
    raise exception '045 raw invite storage column exists';
  end if;
  if (select array_agg(a.name order by a.ordinal)
        from pg_catalog.pg_proc p,
             unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, ordinal)
       where p.oid = 'public.admin_alert_list()'::regprocedure
         and a.mode = 't')
     is distinct from array['label','name','status','connected_at'] then
    raise exception '045 admin list result shape differs';
  end if;
  if exists (
       select from pg_catalog.pg_proc p
        where p.oid = any(admin_fns || worker_fns ||
                          array['public.alert_submit(text,text)'::regprocedure])
          and (not p.prosecdef
               or not ('search_path=pg_catalog, public, auth' = any(p.proconfig)))
     ) then
    raise exception '045 RPC security-definer/search-path differs';
  end if;
end $$;

-- Non-admin callers cannot cross the admin guard.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000045', true);
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000045","role":"authenticated","app_metadata":{}}', true);
do $$
begin
  perform public.admin_alert_list();
  raise exception '045 non-admin request was accepted';
exception when insufficient_privilege then
  if sqlerrm <> 'admin required' then raise; end if;
end $$;
reset role;

-- Issue a fresh capability, prove only its SHA-256 digest is stored, submit it
-- exactly once, and verify the 24-hour/8-minute lifetimes.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000045","role":"authenticated","app_metadata":{"role":"admin"}}', true);
do $$
declare
  verify_name text := 'verify-045-' || pg_catalog.pg_backend_pid() || '-' || pg_catalog.txid_current();
  raw_invite text;
  target_label text;
begin
  raw_invite := public.admin_alert_invite(verify_name, null);
  select a.label into strict target_label
    from public.admin_alert_list() a where a.name = verify_name;
  if raw_invite !~ '^[0-9a-f]{64}$' or target_label !~ '^[a-z0-9_]{1,20}$'
     or raw_invite = target_label then
    raise exception '045 generated capability/label format differs';
  end if;
  perform set_config('verify045.invite', raw_invite, true);
  perform set_config('verify045.label', target_label, true);
  perform set_config('verify045.name', verify_name, true);
end $$;
reset role;

do $$
declare
  raw_invite text := current_setting('verify045.invite');
  target_label text := current_setting('verify045.label');
  stored_hash bytea;
  expires_at timestamptz;
begin
  select r.invite_hash, r.invite_expires_at into strict stored_hash, expires_at
    from public.pf_alert_recipients r where r.label = target_label;
  if stored_hash <> pg_catalog.sha256(pg_catalog.convert_to(raw_invite, 'UTF8'))
     or pg_catalog.encode(stored_hash, 'hex') = raw_invite
     or not exists (
       select from public.pf_alert_recipients r
        where r.label = target_label
          and r.invite_expires_at = r.updated_at + interval '24 hours'
     ) then
    raise exception '045 invite hashing or 24-hour expiry differs';
  end if;
end $$;

set local role anon;
do $$
begin
  if not public.alert_submit(current_setting('verify045.invite'), 'verify-code-once') then
    raise exception '045 valid invitation was rejected';
  end if;
  if public.alert_submit(current_setting('verify045.invite'), 'verify-code-reuse')
     or public.alert_submit(repeat('0', 64), 'verify-code-invalid') then
    raise exception '045 reused/invalid invitation was accepted';
  end if;
end $$;
reset role;

do $$
declare
  target_label text := current_setting('verify045.label');
  work public.pf_alert_work%rowtype;
begin
  select w.* into strict work from public.pf_alert_work w
   where w.label = target_label and w.action = 'connect';
  if work.code <> 'verify-code-once'
     or work.code_expires_at <> work.created_at + interval '8 minutes'
     or exists (select from public.pf_alert_recipients r
                 where r.label = target_label and r.invite_hash is not null) then
    raise exception '045 destructive submit or 8-minute code TTL differs';
  end if;
end $$;

-- Expired, reused, and unknown capabilities intentionally have the same false response.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000045","role":"authenticated","app_metadata":{"role":"admin"}}', true);
do $$
declare
  verify_name text := 'verify-045-expired-' || pg_catalog.pg_backend_pid() || '-' || pg_catalog.txid_current();
  raw_invite text;
  target_label text;
begin
  raw_invite := public.admin_alert_invite(verify_name, null);
  select a.label into strict target_label
    from public.admin_alert_list() a where a.name = verify_name;
  perform set_config('verify045.expired_invite', raw_invite, true);
  perform set_config('verify045.expired_label', target_label, true);
end $$;
reset role;
update public.pf_alert_recipients
   set invite_expires_at = clock_timestamp() - interval '1 second'
 where label = current_setting('verify045.expired_label');
set local role anon;
do $$
begin
  if public.alert_submit(current_setting('verify045.expired_invite'), 'verify-code-expired')
     or public.alert_submit(current_setting('verify045.invite'), 'verify-code-reused')
     or public.alert_submit(repeat('f', 64), 'verify-code-unknown') then
    raise exception '045 invalid/reused/expired response differs';
  end if;
end $$;
reset role;
set local role service_role;
select public.alert_cleanup();
reset role;
do $$
begin
  if not exists (select from public.pf_alert_recipients r
                  where r.label = current_setting('verify045.expired_label')
                    and r.status = 'expired' and r.invite_hash is null) then
    raise exception '045 expired invitation cleanup failed';
  end if;
end $$;

-- Claiming returns the required object and erases the code before the worker runs.
set local role service_role;
do $$
declare
  job jsonb;
begin
  job := public.alert_next();
  if job is null
     or job->>'label' <> current_setting('verify045.label')
     or job->>'action' <> 'connect'
     or job->>'code' <> 'verify-code-once'
     or (job->>'generation') !~ '^[0-9a-f-]{36}$'
     or (select array_agg(k order by k) from jsonb_object_keys(job) as keys(k))
        is distinct from array['action','code','generation','label'] then
    raise exception '045 next-work object differs: %', job;
  end if;
  perform set_config('verify045.connect_generation', job->>'generation', true);
end $$;
reset role;
do $$
begin
  if not exists (
    select from public.pf_alert_work w
     where w.label = current_setting('verify045.label')
       and w.action = 'connect' and w.code is null
       and w.code_expires_at is null and w.claim_until > clock_timestamp()
  ) then
    raise exception '045 code claim was not destructive';
  end if;
end $$;
set local role service_role;
do $$
declare
  generation uuid := current_setting('verify045.connect_generation')::uuid;
begin
  if not public.alert_finish(current_setting('verify045.label'), generation, 'connect', true)
     or public.alert_finish(current_setting('verify045.label'), generation, 'connect', true) then
    raise exception '045 finish/superseded result differs';
  end if;
end $$;
reset role;

-- Stop is durable until remove acknowledgement; failed removal is delayed.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000045","role":"authenticated","app_metadata":{"role":"admin"}}', true);
do $$
begin
  if not public.admin_alert_stop(current_setting('verify045.label')) then
    raise exception '045 stop rejected an existing label';
  end if;
end $$;
reset role;
set local role service_role;
do $$
declare job jsonb;
begin
  job := public.alert_next();
  if job->>'label' <> current_setting('verify045.label')
     or job->>'action' <> 'remove' or job->>'code' is not null then
    raise exception '045 durable removal was not dispatched: %', job;
  end if;
  perform set_config('verify045.remove_generation', job->>'generation', true);
  if not public.alert_finish(
       current_setting('verify045.label'), (job->>'generation')::uuid, 'remove', false
     ) then
    raise exception '045 removal failure was not accepted';
  end if;
end $$;
reset role;
do $$
begin
  if not exists (
    select from public.pf_alert_work w
     where w.label = current_setting('verify045.label') and w.action = 'remove'
       and w.claim_until is null and w.retry_at > clock_timestamp()
  ) then
    raise exception '045 failed removal was not delayed durably';
  end if;
end $$;
update public.pf_alert_work set retry_at = clock_timestamp()
 where label = current_setting('verify045.label') and action = 'remove';
set local role service_role;
do $$
declare job jsonb;
begin
  job := public.alert_next();
  if job->>'action' <> 'remove'
     or not public.alert_finish(
       job->>'label', (job->>'generation')::uuid, job->>'action', true
     ) then
    raise exception '045 removal acknowledgement failed';
  end if;
end $$;
reset role;

-- Reconnect keeps the stable label/name and queues remove ahead of connect.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000045","role":"authenticated","app_metadata":{"role":"admin"}}', true);
do $$
declare raw_invite text;
begin
  raw_invite := public.admin_alert_invite('must-not-replace-name', current_setting('verify045.label'));
  if not exists (
    select from public.admin_alert_list() a
     where a.label = current_setting('verify045.label')
       and a.name = current_setting('verify045.name')
  ) then
    raise exception '045 reconnect changed stable label/name';
  end if;
  perform set_config('verify045.reconnect_invite', raw_invite, true);
end $$;
reset role;
set local role anon;
do $$
begin
  if not public.alert_submit(current_setting('verify045.reconnect_invite'), 'verify-code-reconnect') then
    raise exception '045 reconnect submit failed';
  end if;
end $$;
reset role;
set local role service_role;
do $$
declare first_job jsonb; second_job jsonb;
begin
  first_job := public.alert_next();
  if first_job->>'action' <> 'remove' then
    raise exception '045 removal was not prioritized: %', first_job;
  end if;
  if not public.alert_finish(first_job->>'label', (first_job->>'generation')::uuid, 'remove', true) then
    raise exception '045 reconnect removal finish failed';
  end if;
  second_job := public.alert_next();
  if second_job->>'action' <> 'connect' or second_job->>'code' <> 'verify-code-reconnect' then
    raise exception '045 reconnect connection did not follow removal: %', second_job;
  end if;
  if not public.alert_finish(second_job->>'label', (second_job->>'generation')::uuid, 'connect', true) then
    raise exception '045 reconnect finish failed';
  end if;
end $$;
reset role;

rollback;
select '045 alert recipients verify: ok' as result;
