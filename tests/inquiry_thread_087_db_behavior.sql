\set QUIET on
begin;
insert into auth.users(id, raw_app_meta_data) values
  ('00000000-0000-4000-8000-000000000871','{"role":"admin"}'),('00000000-0000-4000-8000-000000000872','{"role":"user"}');
create function pg_temp.login(who text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', who, false), set_config('request.jwt.claims',
    json_build_object('sub', who, 'app_metadata', (select raw_app_meta_data from auth.users where id = who::uuid))::text, false) $$;
set local role anon;
select public.pf_submit_inquiry_with_link('00000000-0000-4000-8000-0000000087b1','합성 매물','01000000000','문의 내용: 합성 질문',
  '{"privacy_consent":true,"source":"public-inquiry-mvp","inquiry_type":"listing","source_channel":"platform","callback_time":"anytime"}')->>'token' as token \gset
select set_config('t.token', :'token', false) \gset
do $$ declare r jsonb; begin
  r := public.pf_inquiry_read(current_setting('t.token'));
  assert r->>'title' = '합성 매물' and r->'messages' = '[]' and r::text not like '%0100000%', 'the link never shows the phone number';
  assert public.pf_inquiry_read(repeat('a',64)) is null and public.pf_inquiry_read('x') is null and public.pf_inquiry_read(null) is null;
  assert public.pf_inquiry_write(repeat('a',64),'안녕하세요') is null, 'a guessed link writes nothing';
  begin perform public.pf_admin_inquiry_thread(gen_random_uuid()); raise exception 'open' using errcode='XX000'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.pf_inquiry_messages; raise exception 'open' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select id as inquiry from public.inquiries where listing_title = '합성 매물' \gset
select set_config('t.id', :'inquiry', false) \gset
select pg_temp.login('00000000-0000-4000-8000-000000000872') \gset
set local role authenticated;
do $$ begin
  begin perform public.pf_admin_inquiry_answer(current_setting('t.id')::uuid,'답','소속공인중개사 합성'); raise exception 'open' using errcode='XX000'; exception when insufficient_privilege then null; end;
  begin perform public.pf_admin_inquiry_link(current_setting('t.id')::uuid); raise exception 'open' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select pg_temp.login('00000000-0000-4000-8000-000000000871') \gset
set local role authenticated;
do $$ declare r jsonb; begin
  r := public.pf_admin_inquiry_answer(current_setting('t.id')::uuid,' 네, 볼 수 있습니다. ','소속공인중개사 합성');
  assert r->0->>'body' = '네, 볼 수 있습니다.' and r->0->>'signed_as' = '소속공인중개사 합성';
  begin perform public.pf_admin_inquiry_answer(current_setting('t.id')::uuid,'서명 없음',''); raise exception 'unsigned' using errcode='XX000'; exception when check_violation then null; end;
  for i in 1..5 loop perform set_config('t.link'||i, public.pf_admin_inquiry_link(current_setting('t.id')::uuid)->>'token', false); end loop;
end $$;
reset role;
do $$ begin
  assert (select status from public.inquiries where id = current_setting('t.id')::uuid) = 'read', 'an answer marks it read';
  assert (select count(*) = 4 from public.pf_inquiry_links), 'own link and the last three';
  delete from public.pf_request_watch_events;
end $$;
set local role anon;
do $$ declare r jsonb; begin
  assert public.pf_inquiry_read(current_setting('t.link1')) is null and public.pf_inquiry_read(current_setting('t.link5')) is not null;
  r := public.pf_inquiry_write(current_setting('t.token'),'토요일 오전도 되나요?');
  assert jsonb_array_length(r) = 2 and r->1->>'sender' = 'customer';
  assert jsonb_array_length(public.pf_inquiry_write(current_setting('t.token'),'토요일 오전도 되나요?')) = 2, 'a double tap is one message';
  begin perform public.pf_inquiry_write(current_setting('t.token'),'  '); raise exception 'blank' using errcode='XX000'; exception when invalid_parameter_value then null; end;
  for i in 1..9 loop perform public.pf_inquiry_write(current_setting('t.token'),'추가 '||i); end loop;
  begin perform public.pf_inquiry_write(current_setting('t.token'),'너무 많음'); raise exception 'no limit' using errcode='XX000'; exception when raise_exception then null; end;
end $$;
reset role;
do $$ begin
  assert (select status from public.inquiries where id = current_setting('t.id')::uuid) = 'unread', 'a reply asks for attention again';
  assert (select count(*) = 10 from public.pf_request_watch_events where event_kind = 'site_inquiry' and source_id = current_setting('t.id')::uuid);
  update public.inquiries set created_at = now() - interval '200 days' where id = current_setting('t.id')::uuid;
  update public.pf_inquiry_messages set created_at = now() - interval '181 days';
  assert public.pf_inquiry_read(current_setting('t.token')) is null, 'old links stop';
  delete from public.inquiries where id = current_setting('t.id')::uuid;
  assert not exists (select from public.pf_inquiry_messages) and not exists (select from public.pf_inquiry_links), 'deleting the inquiry deletes the conversation';
end $$;
rollback;
\echo ok - private link, signed answers, one alert per reply, limits, expiry and deletion
