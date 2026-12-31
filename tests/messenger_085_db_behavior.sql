\set QUIET on
insert into auth.users(id, raw_app_meta_data) values
  ('00000000-0000-4000-8000-000000000851','{"role":"admin"}'),('00000000-0000-4000-8000-000000000852','{"role":"user"}');
insert into public.inquiries(id, listing_id, listing_title, name, phone, message, status, metadata, created_at) values
  ('00000000-0000-4000-8000-0000000085a1', null, '합성이름 01000000000', '합성이름', '01000000000', '합성 내용', 'unread', '{"inquiry_type":"callback","privacy_consent":true,"source_channel":"website","callback_time":"anytime"}', now());
create function pg_temp.login(who text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', who, false), set_config('request.jwt.claims',
    json_build_object('sub', who, 'app_metadata', (select raw_app_meta_data from auth.users where id = who::uuid))::text, false) $$;
select pg_temp.login('00000000-0000-4000-8000-000000000852') \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_messenger('code'); raise exception 'member got a code' using errcode = 'XX000'; exception when insufficient_privilege then null; end;
  begin perform public.messenger_act('telegram','1','today'); raise exception 'browser reached the bot call' using errcode = 'XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.login('00000000-0000-4000-8000-000000000851') \gset
set role authenticated;
select public.pf_admin_messenger('code')->>'code' as old_code \gset
select public.pf_admin_messenger('code')->>'code' as code \gset
set role service_role;
select set_config('t.code', :'code', false), set_config('t.old', :'old_code', false) \gset
do $$ declare r jsonb; begin
  assert public.messenger_act('telegram','77','today') is null, 'a stranger gets nothing';
  assert not public.messenger_link('telegram','77',current_setting('t.old')), 'a newer code replaces the old one';
  assert public.messenger_link('telegram','77',current_setting('t.code'));
  assert not public.messenger_link('telegram','78',current_setting('t.code')), 'a code works once';
  assert public.messenger_act('telegram','77','today')->>'inquiries' = '1';
  r := public.messenger_act('telegram','77','inquiries');
  assert r->'rows'->0->>'kind' = 'callback' and r::text not like '%합성이름%' and r::text not like '%0100000%' and r::text not like '%합성 내용%', 'no personal data';
  assert public.messenger_act('telegram','77','seen','00000000-0000-4000-8000-0000000085a1') = '{"changed":true}';
  assert public.messenger_act('telegram','77','seen','00000000-0000-4000-8000-0000000085a1') = '{"changed":false}', 'a second tap does nothing';
end $$;
reset role;
do $$ begin
  assert (select count(*) = 1 from public.inquiry_status_audit where actor_id = '00000000-0000-4000-8000-000000000851');
  update auth.users set raw_app_meta_data = '{"role":"user"}' where id = '00000000-0000-4000-8000-000000000851';
  assert public.messenger_act('telegram','77','today') is null, 'losing the admin role ends access at once';
  update auth.users set raw_app_meta_data = '{"role":"admin"}' where id = '00000000-0000-4000-8000-000000000851';
end $$;
set role authenticated;
do $$ begin
  assert public.pf_admin_messenger('status')->>'channel' = 'telegram';
  assert public.pf_admin_messenger('stop') = '{}';
end $$;
reset role;
do $$ begin
  assert public.messenger_act('telegram','77','today') is null;
  insert into public.pf_messenger_codes values ('00000000-0000-4000-8000-000000000851', encode(sha256('late'),'hex'), now() - interval '1 second');
  assert not public.messenger_link('telegram','77','late'), 'an expired code fails';
end $$;
\echo ok - one-time codes, admin check on every tap, no personal data, second tap harmless
