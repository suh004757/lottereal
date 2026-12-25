-- Run after apply-047-request-watch-content.sql. Synthetic writes are rolled back.
begin;
set local statement_timeout = '30s';

-- Object shape and effective privilege checks.
do $$
declare
  worker_fns regprocedure[] := array[
    'public.pf_request_watch_batch(timestamptz,timestamptz,text)'::regprocedure,
    'public.alert_watch_connections()'::regprocedure,
    'public.alert_watch_disconnect(text,timestamptz)'::regprocedure
  ];
  fn regprocedure;
begin
  if not exists (
       select from pg_catalog.pg_attribute
        where attrelid = 'public.pf_request_watch_events'::regclass
          and attname = 'source_id' and atttypid = 'uuid'::regtype
          and not attnotnull and not attisdropped
     ) then
    raise exception '047 source identifier column differs';
  end if;
  if not exists (
       select from pg_catalog.pg_constraint
        where conrelid = 'public.pf_request_watch_events'::regclass
          and conname = 'pf_request_watch_events_event_kind_check'
          and pg_catalog.pg_get_constraintdef(oid) like '%site_inquiry%'
     ) then
    raise exception '047 event-kind check differs';
  end if;
  if not exists (
       select from pg_catalog.pg_trigger
        where tgrelid = 'public.inquiries'::regclass
          and tgname = 'inquiries_request_watch_event' and tgenabled = 'O'
          and not tgisinternal
     ) then
    raise exception '047 inquiry trigger missing';
  end if;

  foreach fn in array worker_fns loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute')
       or not has_function_privilege('service_role', fn, 'execute') then
      raise exception '047 RPC effective grants differ: %', fn;
    end if;
  end loop;
  if has_table_privilege('service_role', 'public.pf_request_watch_events', 'select')
     or has_table_privilege('service_role', 'public.pf_request_watch_clock', 'select')
     or has_table_privilege('anon', 'public.pf_request_watch_events', 'select')
     or has_table_privilege('authenticated', 'public.pf_request_watch_events', 'select') then
    raise exception '047 private watcher table grant leaked';
  end if;
  if exists (
       select from pg_catalog.pg_proc p
        where p.oid = any(worker_fns)
          and (not p.prosecdef
               or not ('search_path=pg_catalog, public' = any(p.proconfig)))
     ) then
    raise exception '047 RPC security-definer/search-path differs';
  end if;
  if (select p.prorettype from pg_catalog.pg_proc p
       where p.oid = 'public.pf_request_watch_batch(timestamptz,timestamptz,text)'::regprocedure)
     <> 'jsonb'::regtype then
    raise exception '047 batch is not a scalar jsonb result';
  end if;
  if (select p.proargnames from pg_catalog.pg_proc p
       where p.oid = 'public.pf_request_watch_batch(timestamptz,timestamptz,text)'::regprocedure)
     is distinct from array['p_since','p_content_since','p_label'] then
    raise exception '047 batch parameter names differ';
  end if;
  if (select array_agg(a.name order by a.ordinal)
        from pg_catalog.pg_proc p,
             unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, ordinal)
       where p.oid = 'public.alert_watch_connections()'::regprocedure
         and a.mode = 't')
     is distinct from array['label','connected_at'] then
    raise exception '047 connection roster exposes unexpected fields';
  end if;
end $$;

-- Create one active synthetic recipient without a display name in any RPC result.
do $$
declare
  target_label text := 'v047_' || pg_catalog.pg_backend_pid();
  connected timestamptz := clock_timestamp();
begin
  insert into public.pf_alert_recipients(
    label, display_name, status, connected_at, created_at, updated_at
  ) values (target_label, 'verify recipient', 'active', connected, connected, connected);
  perform set_config('verify047.label', target_label, true);
  perform set_config('verify047.connected', connected::text, true);
end $$;

set local role service_role;
do $$
declare
  roster jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into roster
    from public.alert_watch_connections() c
   where c.label = current_setting('verify047.label');
  if jsonb_array_length(roster) <> 1
     or (select array_agg(k order by k)
           from jsonb_object_keys(roster->0) keys(k))
        is distinct from array['connected_at','label'] then
    raise exception '047 active roster shape differs: %', roster;
  end if;
end $$;
reset role;

-- A leading anonymous event is returned as counts only. The next call returns
-- the consecutive eligible detail, so counts never duplicate detailed events.
do $$
declare
  start_at timestamptz;
  anonymous_at timestamptz;
  inquiry_id uuid := pg_catalog.gen_random_uuid();
begin
  select last_stamp into start_at from public.pf_request_watch_clock where singleton;
  perform pg_catalog.pg_advisory_xact_lock(43043, 1);
  update public.pf_request_watch_clock
     set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
   where singleton returning last_stamp into anonymous_at;
  insert into public.pf_request_watch_events(event_kind, event_at, source_id)
    values ('listing_request', anonymous_at, null);
  insert into public.inquiries(
    id, listing_title, name, phone, email, message, status, metadata
  ) values (
    inquiry_id, 'synthetic listing', 'V', '01000000000', '',
    '문의 내용: 연락 주세요', 'unread',
    '{"source":"public-inquiry-mvp","inquiry_type":"consultation","source_channel":"website","callback_time":"anytime","privacy_consent":true}'::jsonb
  );
  perform set_config('verify047.start', start_at::text, true);
  perform set_config('verify047.inquiry_id', inquiry_id::text, true);
end $$;

set local role service_role;
do $$
declare
  first_batch jsonb;
  second_batch jsonb;
  first_fence timestamptz;
begin
  first_batch := public.pf_request_watch_batch(
    current_setting('verify047.start')::timestamptz,
    '-infinity'::timestamptz,
    current_setting('verify047.label')
  );
  if (select array_agg(k order by k) from jsonb_object_keys(first_batch) keys(k))
       is distinct from array['counts','details','fence_at']
     or first_batch->'details' <> '[]'::jsonb
     or first_batch->'counts' <> '{"listing_request":1,"member_withdrawal":0,"site_inquiry":0}'::jsonb then
    raise exception '047 leading counts-only batch differs: %', first_batch;
  end if;
  first_fence := (first_batch->>'fence_at')::timestamptz;

  second_batch := public.pf_request_watch_batch(
    first_fence,
    '-infinity'::timestamptz,
    current_setting('verify047.label')
  );
  if jsonb_array_length(second_batch->'details') <> 1
     or second_batch->'counts' <> '{"listing_request":0,"member_withdrawal":0,"site_inquiry":0}'::jsonb
     or second_batch->'details'->0->>'kind' <> 'site_inquiry'
     or second_batch->'details'->0->>'id' <> current_setting('verify047.inquiry_id')
     or (select array_agg(k order by k)
           from jsonb_object_keys(second_batch->'details'->0) keys(k))
        is distinct from array[
          'callback_time','event_at','id','inquiry_type','kind',
          'message'
        ]
     or second_batch::text ~ '01000000000|verify recipient|"name"|"phone"' then
    raise exception '047 safe detail batch differs: %', second_batch;
  end if;
  perform set_config('verify047.after_detail', second_batch->>'fence_at', true);
end $$;
reset role;

-- Web receipts include those with a Zigbang referral. The separate mail flow
-- writes to external_inquiry_receipts, not this table.
do $$
begin
  insert into public.inquiries(
    id, listing_title, name, phone, email, message, status, metadata
  ) values
  (pg_catalog.gen_random_uuid(), 'synthetic other', 'V', '01000000000', '',
   'synthetic other inquiry', 'unread',
   '{"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"other","callback_time":"today-afternoon","privacy_consent":true}'::jsonb),
  (pg_catalog.gen_random_uuid(), 'synthetic external', 'V', '01000000000', '',
   'synthetic external inquiry', 'unread',
   '{"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"zigbang","callback_time":"today-afternoon","privacy_consent":true}'::jsonb);
end $$;
set local role service_role;
do $$
declare batch jsonb;
begin
  batch := public.pf_request_watch_batch(
    current_setting('verify047.after_detail')::timestamptz,
    null,
    current_setting('verify047.label')
  );
  if batch->'details' <> '[]'::jsonb
     or batch->'counts' <> '{"listing_request":0,"member_withdrawal":0,"site_inquiry":2}'::jsonb then
    raise exception '047 feature-off/assistant-source batch differs';
  end if;
end $$;
reset role;

-- Detail batches stop expanding after three events and count the remainder.
do $$
declare
  start_at timestamptz;
  n integer;
begin
  select last_stamp into start_at from public.pf_request_watch_clock where singleton;
  for n in 1..4 loop
    insert into public.inquiries(
      id, listing_title, name, phone, email, message, status, metadata
    ) values (
      pg_catalog.gen_random_uuid(), 'synthetic capped ' || n, 'V', '01000000000', '',
      'synthetic capped inquiry', 'unread',
      '{"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"website","callback_time":"anytime","privacy_consent":true}'::jsonb
    );
  end loop;
  perform set_config('verify047.cap_start', start_at::text, true);
end $$;
set local role service_role;
do $$
declare
  first_batch jsonb;
  second_batch jsonb;
  first_fence timestamptz;
begin
  first_batch := public.pf_request_watch_batch(
    current_setting('verify047.cap_start')::timestamptz,
    '-infinity'::timestamptz,
    current_setting('verify047.label')
  );
  if jsonb_array_length(first_batch->'details') <> 3
     or first_batch->'counts' <> '{"listing_request":0,"member_withdrawal":0,"site_inquiry":1}'::jsonb then
    raise exception '047 three-detail cap differs: %', first_batch;
  end if;
  first_fence := (first_batch->>'fence_at')::timestamptz;
  second_batch := public.pf_request_watch_batch(
    first_fence,
    current_setting('verify047.cap_start')::timestamptz,
    current_setting('verify047.label')
  );
  if jsonb_array_length(second_batch->'details') <> 0
     or second_batch->'counts' <> '{"listing_request":0,"member_withdrawal":0,"site_inquiry":0}'::jsonb then
    raise exception '047 post-cap remainder differs: %', second_batch;
  end if;
end $$;
reset role;

-- Deleted/cancelled source work is skipped.
do $$
declare
  start_at timestamptz;
  inquiry_id uuid := pg_catalog.gen_random_uuid();
begin
  select last_stamp into start_at from public.pf_request_watch_clock where singleton;
  insert into public.inquiries(
    id, listing_title, name, phone, email, message, status, metadata
  ) values (
    inquiry_id, 'synthetic cancelled', 'V', '01000000000', '',
    'synthetic cancelled inquiry', 'unread',
    '{"source":"public-inquiry-mvp","inquiry_type":"callback","source_channel":"website","callback_time":"anytime","privacy_consent":true}'::jsonb
  );
  delete from public.inquiries where id = inquiry_id;
  perform set_config('verify047.cancel_start', start_at::text, true);
end $$;
set local role service_role;
do $$
declare batch jsonb;
begin
  batch := public.pf_request_watch_batch(
    current_setting('verify047.cancel_start')::timestamptz,
    current_setting('verify047.cancel_start')::timestamptz,
    current_setting('verify047.label')
  );
  if batch->'details' <> '[]'::jsonb
     or batch->'counts' <> '{"listing_request":0,"member_withdrawal":0,"site_inquiry":0}'::jsonb then
    raise exception '047 cancelled source was exposed';
  end if;
end $$;
reset role;

-- connected_at is the removal generation: stale comparisons fail without state
-- change, while the exact generation disconnects and queues durable 045 removal.
set local role service_role;
do $$
begin
  if public.alert_watch_disconnect(
       current_setting('verify047.label'),
       current_setting('verify047.connected')::timestamptz + interval '1 microsecond'
     ) then
    raise exception '047 stale disconnect generation was accepted';
  end if;
  if not public.alert_watch_disconnect(
       current_setting('verify047.label'),
       current_setting('verify047.connected')::timestamptz
     ) then
    raise exception '047 current disconnect generation was rejected';
  end if;
  if exists (select from public.alert_watch_connections()
              where label = current_setting('verify047.label')) then
    raise exception '047 disconnected recipient remains active';
  end if;
end $$;
reset role;
do $$
begin
  if not exists (
    select from public.pf_alert_recipients r
     where r.label = current_setting('verify047.label')
       and r.status = 'disconnected' and r.connected_at is null
  ) or not exists (
    select from public.pf_alert_work w
     where w.label = current_setting('verify047.label') and w.action = 'remove'
       and w.generation is not null and w.claim_until is null
  ) then
    raise exception '047 durable disconnect state differs';
  end if;
end $$;

rollback;
select '047 request watch content verify: ok' as result;