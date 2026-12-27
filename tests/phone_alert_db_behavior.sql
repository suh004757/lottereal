-- Run only against the disposable migration database. No fixture survives.
begin;
do $$
declare a jsonb; b jsonb; dev jsonb; first_token text; row_data record; i int;
  ep constant text := 'https://fcm.googleapis.com/test/';
  pk constant text := 'B'||repeat('A',86); ak constant text := repeat('A',22);
begin
  if public.pf_phone_ready() or exists(select from public.pf_phone_claim()) then raise exception 'default on'; end if;
  insert into public.pf_alert_recipients(label,display_name,status,connected_at)
    values ('phone_a','Fixture A','active',clock_timestamp()),('phone_b','Fixture B','disconnected',null);
  execute 'set local role authenticated';
  begin
    perform public.pf_phone_admin_status();
    raise exception 'non-admin accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  perform set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',true);
  if public.pf_phone_admin_link('phone_a') is not null then raise exception 'link while disabled'; end if;
  execute 'reset role';
  update public.pf_phone_config set enabled=true;
  insert into public.inquiries(listing_title,name,phone,email,message,status,metadata)
    values ('synthetic listing','V','01000000000','','synthetic old inquiry','unread',
      '{"source":"public-inquiry-mvp","inquiry_type":"consultation","source_channel":"website","callback_time":"anytime","privacy_consent":true}');
  a := public.pf_phone_admin_link('phone_a');
  update public.pf_phone_links set expires_at=clock_timestamp()-interval '1 second' where label='phone_a';
  if public.pf_phone_register(a->>'code',ep||'first',pk,ak) is not null then raise exception 'expired accepted'; end if;
  a := public.pf_phone_admin_link('phone_a');
  b := public.pf_phone_admin_link('phone_a');
  execute 'set local role anon';
  if public.pf_phone_register(a->>'token',ep||'first',pk,ak) is not null
    or public.pf_phone_register(b->>'code','https://fcm.googleapis.com.other.example/test',pk,ak) is not null then
    raise exception 'superseded or unsafe endpoint accepted'; end if;
  dev := public.pf_phone_register(b->>'code',ep||'first',pk,ak);
  first_token := dev->>'device_token';
  if first_token is null or public.pf_phone_register(b->>'token',ep||'second',pk,ak) is not null then
    raise exception 'shared consumption failed'; end if;
  if public.pf_phone_device(first_token,'status') <> '{"active":true}'::jsonb
    or public.pf_phone_device(first_token,'test') <> '{"active":true,"queued":false}'::jsonb
    or public.pf_phone_device(repeat('a',64),'disable') <> '{"active":false}'::jsonb then
    raise exception 'device authorization or throttle'; end if;
  execute 'reset role';
  execute 'set local role service_role';
  select * into strict row_data from public.pf_phone_claim(jsonb_build_array(repeat('a',64)));
  if row_data.label <> 'phone_a' or row_data.counts <> '{}'::jsonb or not row_data.test_due then
    raise exception 'old event or intro on first registration'; end if;
  execute 'reset role';
  insert into public.inquiries(listing_title,name,phone,email,message,status,metadata)
    values ('synthetic listing','V','01000000000','','synthetic new inquiry','unread',
      '{"source":"public-inquiry-mvp","inquiry_type":"consultation","source_channel":"website","callback_time":"anytime","privacy_consent":true}');
  perform public.alert_watch_disconnect('phone_a',(select connected_at from public.pf_alert_recipients where label='phone_a'));
  select * into strict row_data from public.pf_phone_claim(jsonb_build_array(repeat('a',64),repeat('b',64)));
  if row_data.counts <> '{"site_inquiry":1,"match_intro":1}'::jsonb or row_data.test_due then
    raise exception 'grouping, disconnected access or missing intro'; end if;
  if exists(select from public.pf_phone_claim()) then raise exception 'duplicate claim'; end if;
  perform public.pf_phone_result(row_data.id,503);
  if not public.pf_phone_ready(row_data.id) then raise exception 'transient disabled'; end if;
  perform public.pf_phone_result(row_data.id,204);
  if not exists(select from public.pf_phone_devices where id=row_data.id and last_success_at is not null) then
    raise exception 'success not recorded'; end if;
  perform public.admin_alert_invite(null,'phone_a');
  if not public.pf_phone_ready(row_data.id) then raise exception 'reconnect disabled phone'; end if;
  b := public.pf_phone_admin_link('phone_b');
  if public.pf_phone_register(b->>'token',ep||'first',pk,ak) is not null then raise exception 'cross-label replacement'; end if;
  for i in 2..5 loop
    a := public.pf_phone_admin_link('phone_a');
    if public.pf_phone_register(a->>'token',ep||i,pk,ak) is null then raise exception 'device count <5'; end if;
  end loop;
  a := public.pf_phone_admin_link('phone_a');
  if public.pf_phone_register(a->>'token',ep||'sixth',pk,ak) is not null then raise exception 'device count >5'; end if;
  perform public.pf_phone_result(row_data.id,410);
  if public.pf_phone_ready(row_data.id) then raise exception 'gone still active'; end if;
  dev := public.pf_phone_register(a->>'token',ep||'sixth',pk,ak);
  if dev is null or public.pf_phone_device(dev->>'device_token','disable') <> '{"active":false}'::jsonb then
    raise exception 'self disable failed'; end if;
  a := public.pf_phone_admin_link('phone_a');
  if not public.admin_alert_stop('phone_a') then raise exception 'Kakao stop rejected'; end if;
  if public.pf_phone_ready()
    or public.pf_phone_register(a->>'token',ep||'seventh',pk,ak) is not null then raise exception 'explicit stop'; end if;
  if public.pf_phone_register(b->>'token',ep||'other',pk,ak) is null then raise exception 'other label affected'; end if;
  if not public.pf_phone_admin_disable('phone_b') then raise exception 'phone-only stop rejected'; end if;
  if public.pf_phone_ready() then raise exception 'admin phone-only stop'; end if;
end $$;
rollback;
select '054 behavior: ok';
