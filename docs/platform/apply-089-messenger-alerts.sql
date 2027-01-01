-- Apply after 087. A new request wakes the bot at once, and an admin can store the bot key from the admin screen.
-- The wake-up call is empty: the bot then asks the database what is new, and gets counts only.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regclass('public.pf_messenger_log') is null or to_regclass('public.pf_request_watch_events') is null or to_regclass('vault.secrets') is null then
    raise exception '089 prerequisite missing'; end if;
  if to_regprocedure('public.messenger_key()') is not null then raise exception '089 already installed; reconcile manually'; end if;
end $$;
create extension if not exists pg_net;

-- The key goes into the encrypted vault; no screen can read it back.
alter table public.pf_messenger_log drop constraint pf_messenger_log_action_check,
  add constraint pf_messenger_log_action_check check (action in ('link','unlink','seen','key'));
create function public.pf_admin_messenger_key(p_key text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, vault as $$
declare actor uuid := public.pf_require_admin(); kept uuid;
begin
  if p_key is null or p_key !~ '^[0-9]{6,14}:[A-Za-z0-9_-]{30,60}$' then raise exception 'invalid key' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(43089, 1);
  select id into kept from vault.secrets where name = 'telegram_bot';
  if kept is null then perform vault.create_secret(p_key, 'telegram_bot', 'Telegram bot key, set from the admin screen');
  else perform vault.update_secret(kept, p_key); end if;
  insert into public.pf_messenger_log(user_id, action) values (actor, 'key');
  return true;
end $$;
create function public.messenger_key() returns text
language sql stable security definer set search_path = pg_catalog, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'telegram_bot' $$;

-- Each connection remembers the last event it was told about. A new one starts from now.
create function public.pf_latest_watch_event() returns bigint
language sql stable security definer set search_path = pg_catalog, public as $$ select coalesce(max(id),0) from public.pf_request_watch_events $$;
alter table public.pf_messenger_links
  add column alerted_to bigint not null default public.pf_latest_watch_event(),
  add column busy_until timestamptz;

-- Hands out what is new and holds that connection for a moment, so two wake-ups never send the same alert twice.
create function public.messenger_alerts(p_channel text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare l record; counts jsonb; newest bigint; due jsonb := '[]';
begin
  for l in select m.* from public.pf_messenger_links m join auth.users u on u.id = m.user_id
      where m.channel = p_channel and u.raw_app_meta_data->>'role' = 'admin'
        and (m.busy_until is null or m.busy_until < clock_timestamp()) order by m.user_id for update of m skip locked loop
    select jsonb_object_agg(k, n), max(top) into counts, newest from (
      select event_kind k, count(*) n, max(id) top from public.pf_request_watch_events where id > l.alerted_to group by 1) e;
    if counts is null then continue; end if;
    update public.pf_messenger_links set busy_until = clock_timestamp() + interval '30 seconds' where user_id = l.user_id;
    due := due || jsonb_build_object('chat', l.chat_id, 'upto', newest, 'counts', counts);
  end loop;
  return due;
end $$;
create function public.messenger_alerted(p_channel text, p_chat text, p_upto bigint, p_sent boolean) returns void
language sql security definer set search_path = pg_catalog, public as $$
  update public.pf_messenger_links set busy_until = null, alerted_to = case when p_sent then greatest(alerted_to, p_upto) else alerted_to end
  where channel = p_channel and chat_id = p_chat $$;

create function public.pf_messenger_wake() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if exists (select from public.pf_messenger_links) then
    perform net.http_post(url := 'https://itcztvceelfvppjwhmvl.supabase.co/functions/v1/telegram-bot?alert=1', body := '{}'::jsonb, timeout_milliseconds := 15000);
  end if;
  return null;
exception when others then return null; -- A visitor's request is stored even when the alert cannot be sent.
end $$;
create trigger pf_messenger_wake after insert on public.pf_request_watch_events for each statement execute function public.pf_messenger_wake();

revoke all on function public.pf_admin_messenger_key(text), public.messenger_key(), public.pf_latest_watch_event(), public.messenger_alerts(text),
  public.messenger_alerted(text,text,bigint,boolean), public.pf_messenger_wake() from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_messenger_key(text) to authenticated;
grant execute on function public.messenger_key(), public.messenger_alerts(text), public.messenger_alerted(text,text,bigint,boolean) to service_role;
notify pgrst,'reload schema';
commit;
