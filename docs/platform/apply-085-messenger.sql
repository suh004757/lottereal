-- Apply after 084. Lets one of our admins check work from a messenger. Nothing works until the bot is set up.
-- The messenger gets counts and listing names only: never a customer's name, phone number or words.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null or to_regclass('public.inquiry_status_audit') is null then
    raise exception '085 prerequisite missing';
  end if;
  if to_regclass('public.pf_messenger_links') is not null then raise exception '085 already installed; reconcile manually'; end if;
end $$;
create table public.pf_messenger_links (
  user_id uuid primary key,
  channel text not null check (channel in ('telegram','kakao')),
  chat_id text not null check (chat_id ~ '^[0-9A-Za-z_-]{1,80}$'),
  linked_at timestamptz not null default clock_timestamp(),
  unique (channel, chat_id)
);
create table public.pf_messenger_codes (
  user_id uuid primary key,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create table if not exists public.pf_messenger_log ( -- kept by the rollback when it holds records
  id bigint generated always as identity primary key,
  user_id uuid not null,
  action text not null check (action in ('link','unlink','seen')),
  target uuid,
  at timestamptz not null default clock_timestamp()
);
alter table public.pf_messenger_links enable row level security;
alter table public.pf_messenger_codes enable row level security;
alter table public.pf_messenger_log enable row level security;
revoke all on public.pf_messenger_links, public.pf_messenger_codes, public.pf_messenger_log from public, anon, authenticated, service_role;

create function public.pf_admin_messenger(p_action text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  code text;
begin
  if p_action = 'code' then
    code := encode(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 'hex');
    insert into public.pf_messenger_codes(user_id, code_hash, expires_at)
      values (actor, encode(sha256(convert_to(code, 'UTF8')), 'hex'), clock_timestamp() + interval '10 minutes')
      on conflict (user_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
    return jsonb_build_object('code', code);
  elsif p_action = 'stop' then
    delete from public.pf_messenger_codes where user_id = actor;
    delete from public.pf_messenger_links where user_id = actor;
    if found then insert into public.pf_messenger_log(user_id, action) values (actor, 'unlink'); end if;
  elsif p_action is distinct from 'status' then
    raise exception 'unknown action' using errcode = '22023';
  end if;
  return coalesce((select jsonb_build_object('channel', channel, 'linked_at', linked_at) from public.pf_messenger_links where user_id = actor), '{}');
end $$;

create function public.messenger_link(p_channel text, p_chat text, p_code text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare who uuid;
begin
  delete from public.pf_messenger_codes c where c.code_hash = encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex')
    and c.expires_at > clock_timestamp() returning c.user_id into who;
  if who is null or not exists (select 1 from auth.users u where u.id = who and u.raw_app_meta_data->>'role' = 'admin') then return false; end if;
  delete from public.pf_messenger_links where channel = p_channel and chat_id = p_chat;
  insert into public.pf_messenger_links(user_id, channel, chat_id) values (who, p_channel, p_chat)
    on conflict (user_id) do update set channel = excluded.channel, chat_id = excluded.chat_id, linked_at = clock_timestamp();
  insert into public.pf_messenger_log(user_id, action) values (who, 'link');
  return true;
end $$;

-- Called by the bot server for a chat. The admin right is looked up again on every tap.
create function public.messenger_act(p_channel text, p_chat text, p_action text, p_target uuid default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  who uuid;
  changed boolean;
begin
  select l.user_id into who from public.pf_messenger_links l join auth.users u on u.id = l.user_id
    where l.channel = p_channel and l.chat_id = p_chat and u.raw_app_meta_data->>'role' = 'admin';
  if who is null then return null; end if;
  if p_action = 'today' then
    return jsonb_build_object(
      'inquiries', (select count(*) from public.inquiries where status = 'unread'),
      'requests', (select count(*) from public.pf_listing_requests where status = 'new'));
  elsif p_action = 'inquiries' then
    -- The title a visitor typed may hold anything, so only our own listing title or the kind of inquiry is passed on.
    return (select jsonb_build_object('total', (select count(*) from public.inquiries where status = 'unread'), 'rows', coalesce(jsonb_agg(
        jsonb_build_object('id', i.id, 'at', i.created_at, 'kind', i.metadata->>'inquiry_type', 'title', i.title) order by i.created_at desc), '[]'))
      from (select q.id, q.created_at, q.metadata, left(p.title, 60) title from public.inquiries q
        left join public.property_listings p on p.id = q.listing_id where q.status = 'unread' order by q.created_at desc limit 5) i);
  elsif p_action = 'seen' then
    update public.inquiries set status = 'read' where id = p_target and status = 'unread';
    changed := found;
    if changed then
      insert into public.inquiry_status_audit(inquiry_id, actor_id, previous_status, new_status) values (p_target, who, 'unread', 'read');
      insert into public.pf_messenger_log(user_id, action, target) values (who, 'seen', p_target);
    end if;
    return jsonb_build_object('changed', changed);
  elsif p_action = 'stop' then
    delete from public.pf_messenger_links where user_id = who;
    insert into public.pf_messenger_log(user_id, action) values (who, 'unlink');
    return '{}';
  end if;
  raise exception 'unknown action' using errcode = '22023';
end $$;
revoke all on function public.pf_admin_messenger(text), public.messenger_link(text,text,text), public.messenger_act(text,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_admin_messenger(text) to authenticated;
grant execute on function public.messenger_link(text,text,text), public.messenger_act(text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
commit;
