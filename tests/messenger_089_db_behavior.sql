\set QUIET on
insert into auth.users(id, raw_app_meta_data) values ('00000000-0000-4000-8000-000000000891','{"role":"admin"}'),('00000000-0000-4000-8000-000000000892','{"role":"user"}');
insert into public.pf_request_watch_events(event_kind, event_at) values ('member_withdrawal', clock_timestamp());
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000892',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000892","app_metadata":{"role":"user"}}',false) \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_messenger_key('1234567:'||repeat('a',35)); raise exception 'a member stored a key' using errcode='XX000'; exception when insufficient_privilege then null; end;
  begin perform public.messenger_key(); raise exception 'a browser read the key' using errcode='XX000'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000891',false), set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000891","app_metadata":{"role":"admin"}}',false) \gset
set role authenticated;
do $$ begin
  begin perform public.pf_admin_messenger_key('not a key'); raise exception 'took a bad key' using errcode='XX000'; exception when invalid_parameter_value then null; end;
  assert public.pf_admin_messenger_key('1234567:'||repeat('a',35)) and public.pf_admin_messenger_key('7654321:'||repeat('b',35));
end $$;
reset role;
set role service_role;
do $$ begin assert public.messenger_key() = '7654321:'||repeat('b',35), 'the newest key is used'; end $$;
reset role;
do $$ declare r jsonb; top bigint; begin
  assert (select count(*) = 1 from vault.secrets where name = 'telegram_bot') and (select secret not like '%bbbb%' from vault.secrets where name = 'telegram_bot');
  assert (select count(*) = 2 from public.pf_messenger_log where action = 'key');
  insert into public.pf_messenger_links(user_id, channel, chat_id) values ('00000000-0000-4000-8000-000000000891','telegram','77'),('00000000-0000-4000-8000-000000000892','telegram','78');
  assert public.messenger_alerts('telegram') = '[]', 'a new connection is not told about old events';
  insert into public.pf_request_watch_events(event_kind, event_at) values ('listing_request', clock_timestamp());
  insert into public.pf_request_watch_events(event_kind, event_at) values ('listing_request', clock_timestamp());
  r := public.messenger_alerts('telegram');
  assert jsonb_array_length(r) = 1 and r->0->>'chat' = '77' and r->0->'counts' = '{"listing_request":2}', 'only an admin, counts only';
  assert public.messenger_alerts('telegram') = '[]', 'a second wake-up waits';
  top := (r->0->>'upto')::bigint;
  perform public.messenger_alerted('telegram','77',top,false);
  assert jsonb_array_length(public.messenger_alerts('telegram')) = 1, 'a failed alert is tried again';
  perform public.messenger_alerted('telegram','77',top,true);
  assert public.messenger_alerts('telegram') = '[]', 'a sent alert is not repeated';
end $$;
\echo ok - key kept in the vault, admins only, each alert once, failed alerts again
