-- 057: collect site feedback without contact fields. Apply after 054/055.
-- No scheduled deletion. The operator deletes expired rows and rows with accidental personal information.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$ begin
  if to_regprocedure('public.pf_require_admin()') is null
     or to_regclass('public.pf_phone_devices') is null then
    raise exception '057 prerequisite missing';
  end if;
end $$;

create function public.pf_feedback_clean(value text) returns text
language sql immutable strict set search_path = pg_catalog as $$
  select btrim(regexp_replace(regexp_replace(value collate "C", E'[\\x09-\\x0d]', ' ', 'g'),
    U&'[\0001-\001f\007f-\009f]', '', 'g'));
$$;

create function public.pf_feedback_has_phone(value text) returns boolean
language sql immutable strict set search_path = pg_catalog as $$
  select exists(select from regexp_matches(value collate "C", '[0-9](?:[ -]*[0-9])*', 'g') r(parts)
    where length(translate(parts[1], ' -', '')) between 9 and 11);
$$;

create table public.pf_feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('inconvenience','incorrect','suggestion','praise')),
  content text not null check (char_length(content) between 5 and 500
    and content = public.pf_feedback_clean(content) and not public.pf_feedback_has_phone(content)),
  source_page text check (source_page in ('index','complex','dashboard','guide','listing','login','me','office','request','seek','terms','feedback')),
  status text not null default 'unread' check (status in ('unread','read','resolved')),
  created_at timestamptz not null
);
create index pf_feedback_recent_idx on public.pf_feedback (created_at desc,id desc);
alter table public.pf_feedback enable row level security;
revoke all on public.pf_feedback from public,anon,authenticated,service_role;
comment on table public.pf_feedback is 'Retain for one year from receipt. Delete expired rows and rows containing accidentally entered personal information manually.';

create function public.pf_submit_feedback(p_kind text,p_content text,p_from text default null) returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare cleaned text; stamp timestamptz;
begin
  if p_kind is null or p_kind not in ('inconvenience','incorrect','suggestion','praise')
     or p_content is null or octet_length(p_content)>8000 then
    raise exception 'FEEDBACK_INVALID' using errcode='22023';
  end if;
  cleaned := public.pf_feedback_clean(p_content);
  if char_length(cleaned) not between 5 and 500 then raise exception 'FEEDBACK_INVALID' using errcode='22023'; end if;
  if public.pf_feedback_has_phone(cleaned) then raise exception 'FEEDBACK_PHONE' using errcode='22023'; end if;
  if p_from not in ('index','complex','dashboard','guide','listing','login','me','office','request','seek','terms','feedback') then p_from := null; end if;
  -- Serialize the rolling cap, dedupe and alert fences under the same lock.
  perform pg_advisory_xact_lock(57057,1);
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'FEEDBACK_INVALID' using errcode='22023';
  end if;
  stamp := clock_timestamp();
  if exists(select from public.pf_feedback f where f.created_at > stamp-interval '10 minutes' and f.content=cleaned) then return; end if;
  if (select count(*) from public.pf_feedback f where f.created_at > stamp-interval '1 hour')>=60 then
    raise exception 'FEEDBACK_RATE_LIMIT' using errcode='22023';
  end if;
  insert into public.pf_feedback(kind,content,source_page,created_at) values(p_kind,cleaned,p_from,stamp);
end $$;

create function public.pf_admin_feedback_unread_count() returns integer
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  perform public.pf_require_admin();
  return (select count(*)::integer from public.pf_feedback f where f.status='unread' and f.created_at>now()-interval '1 year');
end $$;

create function public.pf_admin_list_feedback(p_limit int default 50,p_offset int default 0,p_id uuid default null)
returns table(id uuid,kind text,content text,source_page text,status text,created_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  perform public.pf_require_admin();
  return query select f.id,f.kind,f.content,f.source_page,f.status,f.created_at from public.pf_feedback f
    where f.created_at>now()-interval '1 year' and (p_id is null or f.id=p_id)
    order by f.created_at desc,f.id desc limit greatest(1,least(p_limit,100)) offset greatest(0,p_offset);
end $$;

create function public.pf_admin_set_feedback_status(p_id uuid,p_status text) returns void
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform public.pf_require_admin();
  if p_status is null or p_status not in ('read','resolved') then raise exception 'FEEDBACK_INVALID' using errcode='22023'; end if;
  update public.pf_feedback set status=p_status where id=p_id and created_at>now()-interval '1 year'
    and (status<>'resolved' or p_status='resolved');
end $$;

create function public.pf_feedback_watch_count(p_since timestamptz) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare fence timestamptz;
begin
  perform pg_advisory_xact_lock(57057,1);
  fence := clock_timestamp();
  return jsonb_build_object('fence_at',fence,'count',(select count(*) from public.pf_feedback f
    where f.created_at>greatest(p_since,fence-interval '1 year') and f.created_at<=fence and f.status='unread'));
end $$;

-- Reuse registered phones and the existing delivery pipeline, with an independent
-- cursor so feedback never consumes any existing alert or phone test.
alter table public.pf_phone_devices add column feedback_cursor_at timestamptz;
create function public.pf_phone_claim_feedback()
returns table(id uuid,label text,endpoint text,p256dh text,auth text,counts jsonb,test_due boolean)
language plpgsql security definer set search_path = pg_catalog as $$
declare fence timestamptz; d public.pf_phone_devices; n bigint;
begin
  perform pg_advisory_xact_lock(4545,1);
  if not exists (select from public.pf_phone_config where enabled) then return; end if;
  perform pg_advisory_xact_lock(57057,1);
  fence := clock_timestamp();
  for d in select x.* from public.pf_phone_devices x where x.disabled_at is null order by x.id for update loop
    select count(*) into n from public.pf_feedback f where f.status='unread' and f.created_at<=fence
      and f.created_at>greatest(coalesce(d.feedback_cursor_at,d.registered_at),fence-interval '1 year');
    -- No change for idle devices: a later scan can safely use the same fence.
    if n>0 then
      update public.pf_phone_devices x set feedback_cursor_at=fence where x.id=d.id;
      id:=d.id; label:=d.label; endpoint:=d.endpoint; p256dh:=d.p256dh; auth:=d.auth;
      counts:=jsonb_build_object('site_feedback',n); test_due:=false; return next;
    end if;
  end loop;
end $$;

revoke all on function public.pf_feedback_clean(text),public.pf_feedback_has_phone(text),
  public.pf_submit_feedback(text,text,text),public.pf_admin_feedback_unread_count(),
  public.pf_admin_list_feedback(int,int,uuid),public.pf_admin_set_feedback_status(uuid,text),
  public.pf_feedback_watch_count(timestamptz),public.pf_phone_claim_feedback()
  from public,anon,authenticated,service_role;
grant execute on function public.pf_submit_feedback(text,text,text) to anon,authenticated;
grant execute on function public.pf_admin_feedback_unread_count(),public.pf_admin_list_feedback(int,int,uuid),
  public.pf_admin_set_feedback_status(uuid,text) to authenticated;
grant execute on function public.pf_feedback_watch_count(timestamptz),public.pf_phone_claim_feedback() to service_role;
commit;
