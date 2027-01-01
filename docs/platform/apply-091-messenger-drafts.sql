-- Apply after 089. A linked admin sends photos and words to the bot; they wait in private until a person checks and posts them.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if to_regclass('public.pf_messenger_links') is null or to_regprocedure('public.messenger_alerts(text)') is null then raise exception '091 prerequisite missing'; end if;
  if to_regclass('public.pf_messenger_drafts') is not null then raise exception '091 already installed; reconcile manually'; end if;
end $$;
create table public.pf_messenger_drafts (
  id uuid primary key default gen_random_uuid(),
  number int generated always as identity unique,
  made_by uuid not null,
  status text not null default 'open' check (status in ('open','ready','used','dropped')),
  listing_id uuid references public.property_listings(id),
  made_at timestamptz not null default clock_timestamp(),
  last_at timestamptz not null default clock_timestamp(),
  done_by uuid,
  done_at timestamptz,
  check (listing_id is null or status = 'used')
);
create unique index pf_messenger_drafts_one_open on public.pf_messenger_drafts(made_by) where status = 'open';
create table public.pf_messenger_draft_items (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.pf_messenger_drafts(id),
  source_key text not null unique check (char_length(source_key) <= 120),
  kind text not null check (kind in ('text','photo')),
  album text check (char_length(album) <= 64),
  body text check (char_length(body) <= 4096),
  path text,
  sent_at timestamptz not null default clock_timestamp(),
  check (kind = 'photo' or (body is not null and path is null))
);
create index pf_messenger_draft_items_draft on public.pf_messenger_draft_items(draft_id, sent_at);
alter table public.pf_messenger_drafts enable row level security;
alter table public.pf_messenger_draft_items enable row level security;
revoke all on public.pf_messenger_drafts, public.pf_messenger_draft_items from public, anon, authenticated, service_role;

create function public.pf_messenger_draft_counts(p_draft uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object('number',d.number,'photos',count(i.id) filter (where i.path is not null),
    'missed',count(i.id) filter (where i.kind = 'photo' and i.path is null),'texts',count(i.id) filter (where i.body is not null))
  from public.pf_messenger_drafts d left join public.pf_messenger_draft_items i on i.draft_id = d.id where d.id = p_draft group by d.number $$;

-- What is sent goes to the sender's open draft. After half an hour of silence, or after 접수 끝, the next thing starts a new one.
create function public.messenger_draft_add(p_channel text, p_chat text, p_key text, p_kind text, p_body text, p_album text, p_start boolean) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare who uuid; d public.pf_messenger_drafts; i public.pf_messenger_draft_items; fresh boolean := false; lead boolean;
begin
  select m.user_id into who from public.pf_messenger_links m join auth.users u on u.id = m.user_id
    where m.channel = p_channel and m.chat_id = p_chat and u.raw_app_meta_data->>'role' = 'admin';
  if who is null then return null; end if;
  perform pg_advisory_xact_lock(43091, hashtext(who::text));
  select * into i from public.pf_messenger_draft_items where source_key = p_key;
  if found then
    return public.pf_messenger_draft_counts(i.draft_id) || jsonb_build_object('item',i.id,'draft',i.draft_id,'again',true,'stored',i.path is not null or i.kind = 'text');
  end if;
  update public.pf_messenger_drafts set status = 'ready' where made_by = who and status = 'open' and last_at < clock_timestamp() - interval '30 minutes';
  select * into d from public.pf_messenger_drafts where made_by = who and status = 'open';
  if not found then
    if not coalesce(p_start, false) then return '{"none":true}'; end if;
    if (select count(*) from public.pf_messenger_drafts where made_by = who and made_at > clock_timestamp() - interval '1 day') >= 50 then return '{"full":true}'; end if;
    insert into public.pf_messenger_drafts(made_by) values (who) returning * into d;
    fresh := true;
  elsif (select count(*) from public.pf_messenger_draft_items where draft_id = d.id) >= 60 then return '{"full":true}'; end if;
  lead := p_album is null or not exists (select from public.pf_messenger_draft_items where draft_id = d.id and album = p_album);
  insert into public.pf_messenger_draft_items(draft_id, source_key, kind, album, body) values (d.id, p_key, p_kind, p_album, nullif(btrim(p_body),'')) returning * into i;
  update public.pf_messenger_drafts set last_at = clock_timestamp() where id = d.id;
  return public.pf_messenger_draft_counts(d.id) || jsonb_build_object('item',i.id,'draft',d.id,'fresh',fresh,'lead',lead,'stored',false);
end $$;
create function public.messenger_draft_stored(p_item uuid, p_path text) returns void
language sql security definer set search_path = pg_catalog, public as $$
  update public.pf_messenger_draft_items set path = p_path
   where id = p_item and kind = 'photo' and p_path = 'telegram/' || draft_id || '/' || id || '.jpg' $$;
create function public.messenger_draft_finish(p_channel text, p_chat text, p_number int, p_drop boolean) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare who uuid; target uuid;
begin
  select m.user_id into who from public.pf_messenger_links m join auth.users u on u.id = m.user_id
    where m.channel = p_channel and m.chat_id = p_chat and u.raw_app_meta_data->>'role' = 'admin';
  if who is null then return null; end if;
  perform pg_advisory_xact_lock(43091, hashtext(who::text));
  update public.pf_messenger_drafts set status = case when p_drop then 'dropped' else 'ready' end,
      done_by = case when p_drop then who end, done_at = case when p_drop then clock_timestamp() end
    where made_by = who and (number = p_number or p_number is null) and (status = 'open' or (status = 'ready' and number = p_number)) returning id into target;
  if target is null then return '{"none":true}'; end if;
  return public.pf_messenger_draft_counts(target);
end $$;

create function public.pf_admin_messenger_drafts() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
declare actor uuid := public.pf_require_admin();
begin
  return (select coalesce(jsonb_agg(public.pf_messenger_draft_counts(d.id) || jsonb_build_object('id',d.id,'at',d.made_at,'mine',d.made_by = actor,
      'by',coalesce(nullif(btrim(u.raw_user_meta_data->>'name'),''),nullif(btrim(u.raw_user_meta_data->>'full_name'),'')),
      'texts_list',(select coalesce(jsonb_agg(i.body order by i.sent_at, i.id),'[]'::jsonb) from public.pf_messenger_draft_items i where i.draft_id = d.id and i.body is not null),
      'paths',(select coalesce(jsonb_agg(i.path order by i.sent_at, i.id),'[]'::jsonb) from public.pf_messenger_draft_items i where i.draft_id = d.id and i.path is not null))
      order by d.number desc),'[]'::jsonb)
    from public.pf_messenger_drafts d left join auth.users u on u.id = d.made_by where d.status in ('open','ready'));
end $$;
-- Posted (with its listing) or taken off the list. The record and the photos stay.
create function public.pf_admin_messenger_draft_done(p_draft uuid, p_listing uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare actor uuid := public.pf_require_admin();
begin
  update public.pf_messenger_drafts set status = case when p_listing is null then 'dropped' else 'used' end, listing_id = p_listing, done_by = actor, done_at = clock_timestamp()
    where id = p_draft and status in ('open','ready');
  return found;
end $$;

revoke all on function public.pf_messenger_draft_counts(uuid), public.messenger_draft_add(text,text,text,text,text,text,boolean), public.messenger_draft_stored(uuid,text),
  public.messenger_draft_finish(text,text,int,boolean), public.pf_admin_messenger_drafts(), public.pf_admin_messenger_draft_done(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.messenger_draft_add(text,text,text,text,text,text,boolean), public.messenger_draft_stored(uuid,text), public.messenger_draft_finish(text,text,int,boolean) to service_role;
grant execute on function public.pf_admin_messenger_drafts(), public.pf_admin_messenger_draft_done(uuid,uuid) to authenticated;

-- Every admin may look at photos sent to the bot; only the bot server writes them. The bucket stays private.
create policy messenger_draft_photos_select on storage.objects for select to authenticated using (
  bucket_id = 'admin-intake-images' and (storage.foldername(name))[1] = 'telegram' and auth.jwt() -> 'app_metadata' ->> 'role' = 'admin');
notify pgrst,'reload schema';
commit;
