-- One inquiry, one conversation. The visitor returns with a private link; no account is needed.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.pf_inquiry_links (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.inquiries(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  issued_by uuid,
  issued_at timestamptz not null default clock_timestamp()
);
create index pf_inquiry_links_inquiry on public.pf_inquiry_links(inquiry_id);

create table public.pf_inquiry_messages (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references public.inquiries(id) on delete cascade,
  sender text not null check (sender in ('customer','office')),
  signed_as text check (char_length(signed_as) between 2 and 40),
  body text not null check (char_length(body) between 1 and 1000),
  author_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  check ((sender = 'office') = (signed_as is not null and author_id is not null))
);
create index pf_inquiry_messages_inquiry on public.pf_inquiry_messages(inquiry_id, created_at);

alter table public.pf_inquiry_links enable row level security;
alter table public.pf_inquiry_messages enable row level security;
revoke all on public.pf_inquiry_links, public.pf_inquiry_messages from public, anon, authenticated, service_role;

create function public.pf_inquiry_issue_link(p_id uuid, p_actor uuid) returns text
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare token text; crypto_schema text;
begin
  select n.nspname into strict crypto_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  execute format('select pg_catalog.encode(%I.gen_random_bytes(32),''hex'')', crypto_schema) into token;
  insert into public.pf_inquiry_links(inquiry_id, token_hash, issued_by) values (p_id, sha256(convert_to(token,'UTF8')), p_actor);
  return token;
end $$;

create function public.pf_inquiry_messages_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce(jsonb_agg(jsonb_build_object('sender',m.sender,'signed_as',m.signed_as,'body',m.body,'created_at',m.created_at)
    order by m.created_at, m.id),'[]'::jsonb) from public.pf_inquiry_messages m where m.inquiry_id = p_id $$;

-- The table's own checks and hourly limits still apply to what is stored here.
create function public.pf_submit_inquiry_with_link(p_listing_id uuid, p_listing_title text, p_phone text, p_message text, p_metadata jsonb) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid;
begin
  if coalesce(p_metadata->>'source_channel','') <> 'platform' or octet_length(coalesce(p_listing_title,'')) > 500 then
    raise exception 'invalid inquiry' using errcode = '22023';
  end if;
  insert into public.inquiries(listing_id, listing_title, name, phone, email, message, status, metadata)
  values (p_listing_id, p_listing_title, '', p_phone, '', p_message, 'unread', p_metadata) returning id into target;
  return jsonb_build_object('token', public.pf_inquiry_issue_link(target, null));
end $$;

-- A link works until 180 days after the last thing either side wrote.
create function public.pf_inquiry_by_token(p_token text) returns uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select i.id from public.pf_inquiry_links l join public.inquiries i on i.id = l.inquiry_id
   where p_token ~ '^[0-9a-f]{64}$' and l.token_hash = sha256(convert_to(p_token,'UTF8'))
     and greatest(i.created_at, (select max(m.created_at) from public.pf_inquiry_messages m where m.inquiry_id = i.id))
         > statement_timestamp() - interval '180 days' $$;

create function public.pf_inquiry_read(p_token text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('title',i.listing_title,'listing_id',i.listing_id,'created_at',i.created_at,
    'question',i.message,'messages',public.pf_inquiry_messages_json(i.id))
  from public.inquiries i where i.id = public.pf_inquiry_by_token(p_token) $$;

create function public.pf_inquiry_write(p_token text, p_body text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid := public.pf_inquiry_by_token(p_token); stamp timestamptz; line text := btrim(p_body, E' \t\r\n');
begin
  if target is null then return null; end if;
  if line is null or char_length(line) not between 1 and 1000 then raise exception 'invalid message' using errcode = '22023'; end if;
  perform from public.inquiries where id = target for update;
  -- A second tap on a slow phone must not write the same line twice.
  if exists (select from public.pf_inquiry_messages where inquiry_id = target and sender = 'customer' and body = line
      and created_at > clock_timestamp() - interval '1 minute') then return public.pf_inquiry_messages_json(target); end if;
  if (select count(*) from public.pf_inquiry_messages where inquiry_id = target and sender = 'customer' and created_at > clock_timestamp() - interval '1 hour') >= 10
     or (select count(*) from public.pf_inquiry_messages where inquiry_id = target and sender = 'customer') >= 100 then
    raise exception 'message limit reached' using errcode = 'P0001';
  end if;
  insert into public.pf_inquiry_messages(inquiry_id, sender, body) values (target, 'customer', line);
  update public.inquiries set status = 'unread' where id = target;
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp = greatest(clock_timestamp(), last_stamp + interval '1 microsecond')
    where singleton returning last_stamp into strict stamp;
  insert into public.pf_request_watch_events(event_kind, event_at, source_id) values ('site_inquiry', stamp, target);
  return public.pf_inquiry_messages_json(target);
end $$;

create function public.pf_admin_inquiry_thread(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return public.pf_inquiry_messages_json(p_id);
end $$;

create function public.pf_admin_inquiry_answer(p_id uuid, p_body text, p_signed_as text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin(); previous text;
begin
  select status into previous from public.inquiries where id = p_id for update;
  if not found then raise no_data_found using message = 'inquiry not found'; end if;
  insert into public.pf_inquiry_messages(inquiry_id, sender, signed_as, body, author_id)
  values (p_id, 'office', btrim(p_signed_as), btrim(p_body, E' \t\r\n'), actor);
  if previous = 'unread' then
    update public.inquiries set status = 'read' where id = p_id;
    insert into public.inquiry_status_audit(inquiry_id, actor_id, previous_status, new_status) values (p_id, actor, 'unread', 'read');
  end if;
  return public.pf_inquiry_messages_json(p_id);
end $$;

create function public.pf_admin_inquiry_link(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  perform from public.inquiries where id = p_id for update;
  if not found then raise no_data_found using message = 'inquiry not found'; end if;
  -- Keep the visitor's own link and the last three sent by text.
  delete from public.pf_inquiry_links where id in (select id from public.pf_inquiry_links
    where inquiry_id = p_id and issued_by is not null order by issued_at desc offset 2);
  return jsonb_build_object('token', public.pf_inquiry_issue_link(p_id, actor));
end $$;

revoke all on function public.pf_inquiry_issue_link(uuid,uuid), public.pf_inquiry_messages_json(uuid), public.pf_inquiry_by_token(text),
  public.pf_submit_inquiry_with_link(uuid,text,text,text,jsonb), public.pf_inquiry_read(text), public.pf_inquiry_write(text,text),
  public.pf_admin_inquiry_thread(uuid), public.pf_admin_inquiry_answer(uuid,text,text), public.pf_admin_inquiry_link(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.pf_submit_inquiry_with_link(uuid,text,text,text,jsonb), public.pf_inquiry_read(text), public.pf_inquiry_write(text,text) to anon, authenticated;
grant execute on function public.pf_admin_inquiry_thread(uuid), public.pf_admin_inquiry_answer(uuid,text,text), public.pf_admin_inquiry_link(uuid) to authenticated;
commit;
