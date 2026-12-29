-- Apply after 077. Only new objects and the existing watch-kind check are changed.
-- The watch check takes ACCESS EXCLUSIVE; bound the wait and validation time.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';

create table if not exists public.pf_office_join_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  office_name text check (char_length(office_name) between 1 and 80),
  registration_no text check (registration_no ~ '^[0-9]{5}-[0-9]{4}-[0-9]{5}$'),

  applicant_name text check (char_length(applicant_name) between 1 and 30),
  role text check (role in ('대표','소속공인중개사','중개보조원')),
  phone text check (phone ~ '^0[0-9]{8,10}$'),
  message text check (char_length(message)<=300),
  privacy_version text not null,
  status text not null default 'new' check (status in ('new','checking','invited','declined')),
  handled_by uuid,
  handled_at timestamptz,
  admin_note text check (char_length(admin_note)<=300),
  revision integer not null default 1 check (revision>0),
  forgotten_at timestamptz,
  check (status in ('invited','declined') or forgotten_at is null)
);
-- Also allow reapplying on a local rehearsal of the pre-review draft. The
-- draft's checks on the removed column are dropped with it, not the rows.
drop function if exists public.pf_submit_office_join(text,text,text,text,text,text,text,text);
drop function if exists public.pf_admin_list_office_joins(integer,boolean);
alter table public.pf_office_join_requests
  drop column if exists representative,
  drop constraint if exists pf_office_join_contact_lifecycle;
alter table public.pf_office_join_requests add constraint pf_office_join_contact_lifecycle
  check (case when forgotten_at is null then office_name is not null and registration_no is not null
    and applicant_name is not null and role is not null and phone is not null else
    office_name is null and registration_no is null and applicant_name is null and role is null
    and phone is null and message is null and admin_note is null end);
alter table public.pf_office_join_requests enable row level security;
alter table public.pf_office_join_requests force row level security;
revoke all on public.pf_office_join_requests from public,anon,authenticated,service_role;
create unique index if not exists pf_office_join_open_pair on public.pf_office_join_requests(registration_no,phone)
  where status in ('new','checking');
create index if not exists pf_office_join_phone_time on public.pf_office_join_requests(phone,created_at desc);
create index if not exists pf_office_join_time on public.pf_office_join_requests(created_at desc,id);

-- Match 049's serialized limits. All accepted requests, including open-pair
-- retries, return the same scalar; there is no lookup against member offices.
create or replace function public.pf_submit_office_join(p_office_name text,p_registration_no text,
  p_applicant_name text,p_role text,p_phone text,p_message text,p_privacy_version text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'office application unavailable' using errcode='55000'; end if;
  if p_privacy_version is distinct from 'office-join-078-v2' or
     not coalesce(char_length(p_office_name) between 1 and 80 and char_length(p_registration_no)=16 and
       char_length(p_applicant_name) between 1 and 30 and
       p_role in ('대표','소속공인중개사','중개보조원') and char_length(p_phone) between 1 and 20,false) or
     char_length(p_message)>300 then
    raise exception 'invalid office application' using errcode='22023'; end if;
  p_office_name := btrim(p_office_name,E' \t\r\n');

  p_applicant_name := btrim(p_applicant_name,E' \t\r\n');
  p_phone := translate(btrim(p_phone,E' \t\r\n'),' ()-','');
  p_message := nullif(btrim(p_message,E' \t\r\n'),'');
  if p_office_name='' or p_applicant_name='' or
     (p_office_name||p_applicant_name) collate "C" ~ '[[:cntrl:]]' or
     translate(p_message,E'\t\r\n','') collate "C" ~ '[[:cntrl:]]' or
     p_registration_no !~ '^[0-9]{5}-[0-9]{4}-[0-9]{5}$' or p_phone !~ '^0[0-9]{8,10}$' then
    raise exception 'invalid office application' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(33034,78);
  stamp := clock_timestamp();
  if exists(select from public.pf_office_join_requests where registration_no=p_registration_no and phone=p_phone
    and status in ('new','checking')) then return true; end if;
  if (select count(*) from public.pf_office_join_requests where phone=p_phone and created_at>=stamp-interval '24 hours')>=3 or
     (select count(*) from public.pf_office_join_requests where created_at>=stamp-interval '1 hour')>=30 then
    raise exception 'office application limit' using errcode='P0001'; end if;
  insert into public.pf_office_join_requests(created_at,office_name,registration_no,applicant_name,role,phone,message,privacy_version)
  values(stamp,p_office_name,p_registration_no,p_applicant_name,p_role,p_phone,p_message,p_privacy_version);
  return true;
end $$;

-- A count-only mode gives Today's tasks no application data and avoids the page cap.
create or replace function public.pf_admin_list_office_joins(p_offset integer default 0,p_count_only boolean default false,p_finished_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  perform public.pf_require_admin();
  if p_count_only then
    return (select to_jsonb(count(*)) from public.pf_office_join_requests where forgotten_at is null and
      case when p_finished_only then status in ('invited','declined') and phone is not null else status in ('new','checking') end);
  end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.priority,r.created_at desc,r.id) from (
    select j.*,case when status in ('new','checking') then 0 else 1 end as priority
    from public.pf_office_join_requests j where forgotten_at is null
      and (p_finished_only is not true or (status in ('invited','declined') and phone is not null))
    order by priority,created_at desc,id limit 25 offset greatest(p_offset,0)) r),'[]'::jsonb);
end $$;

create or replace function public.pf_admin_update_office_join(p_id uuid,p_revision integer,p_status text,p_note text default null)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); r public.pf_office_join_requests;
begin
  select * into r from public.pf_office_join_requests where id=p_id for update;
  if not found or r.revision is distinct from p_revision or r.forgotten_at is not null then
    raise exception 'office application changed' using errcode='40001'; end if;
  if not coalesce((r.status='new' and p_status in ('checking','declined')) or
                   (r.status='checking' and p_status in ('invited','declined')),false) or char_length(p_note)>300 then
    raise exception 'invalid office application update' using errcode='22023'; end if;
  update public.pf_office_join_requests set status=p_status,handled_at=clock_timestamp(),handled_by=actor,
    admin_note=coalesce(nullif(btrim(p_note),''),admin_note),revision=revision+1 where id=r.id;
  return true;
end $$;

create or replace function public.pf_admin_forget_office_join(p_id uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid := public.pf_require_admin(); r public.pf_office_join_requests; stamp timestamptz;
begin
  select * into r from public.pf_office_join_requests where id=p_id for update;
  if not found or r.forgotten_at is not null or r.revision is distinct from p_revision then
    raise exception 'office application changed' using errcode='40001'; end if;
  if r.status not in ('invited','declined') then
    raise exception 'office application in progress' using errcode='55000'; end if;
  stamp := clock_timestamp();
  update public.pf_office_join_requests set phone=null,applicant_name=null,message=null,admin_note=null,
    office_name=null,registration_no=null,role=null,forgotten_at=stamp,revision=revision+1,
    handled_by=actor,handled_at=stamp where id=r.id;
  return true;
end $$;

-- As in 074, use the existing phone alert's serialized count-only event stream.
-- There is deliberately no source ID or content in the notification event.
alter table public.pf_request_watch_events drop constraint pf_request_watch_events_event_kind_check;
alter table public.pf_request_watch_events add constraint pf_request_watch_events_event_kind_check
  check(event_kind in ('listing_request','member_withdrawal','site_inquiry','seek_request','visit_request','office_join_request'));
create or replace function public.pf_office_join_watch() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz;
begin
  perform pg_advisory_xact_lock(43043,1);
  update public.pf_request_watch_clock set last_stamp=greatest(clock_timestamp(),last_stamp+interval '1 microsecond')
    where singleton returning last_stamp into strict stamp;
  insert into public.pf_request_watch_events(event_kind,event_at,source_id) values('office_join_request',stamp,null);
  return new;
end $$;
drop trigger if exists pf_office_join_watch on public.pf_office_join_requests;
create trigger pf_office_join_watch after insert on public.pf_office_join_requests for each row execute function public.pf_office_join_watch();

-- Kakao uses the same recipient gate, event clock and cursor as the original
-- batch. Count only events in the fence it actually returned; do not attach
-- an application ID or change the legacy response shape.
create or replace function public.pf_request_watch_batch_078(p_since timestamptz,p_content_since timestamptz,p_label text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare batch jsonb; total bigint;
begin
  batch := public.pf_request_watch_batch(p_since,p_content_since,p_label);
  select count(*) into total from public.pf_request_watch_events where event_kind='office_join_request'
    and event_at>p_since and event_at<=(batch->>'fence_at')::timestamptz;
  if total>0 then batch := jsonb_set(batch,'{counts,office_join_request}',to_jsonb(total)); end if;
  return batch;
end $$;
revoke all on function public.pf_request_watch_batch_078(timestamptz,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.pf_request_watch_batch_078(timestamptz,timestamptz,text) to service_role;

revoke all on function public.pf_submit_office_join(text,text,text,text,text,text,text),
  public.pf_admin_list_office_joins(integer,boolean,boolean),public.pf_admin_update_office_join(uuid,integer,text,text),
  public.pf_admin_forget_office_join(uuid,integer),public.pf_office_join_watch() from public,anon,authenticated,service_role;
grant execute on function public.pf_submit_office_join(text,text,text,text,text,text,text) to anon,authenticated;
grant execute on function public.pf_admin_list_office_joins(integer,boolean,boolean),public.pf_admin_update_office_join(uuid,integer,text,text),
  public.pf_admin_forget_office_join(uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
