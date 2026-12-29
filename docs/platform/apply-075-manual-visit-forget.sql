-- Apply after 074. No data is erased when this migration runs.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';

drop function if exists public.pf_visit_forget(boolean);

create or replace function public.pf_visit_is_finished(p_status text,p_days date[],p_agreed_day date,p_today date)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(case p_status
    when 'declined' then true
    when 'cancelled' then true
    when 'confirmed' then p_agreed_day<p_today
    when 'new' then (select max(d) from unnest(p_days) d)<p_today
    else false end,false);
$$;

create or replace function public.pf_admin_forget_visit(p_id uuid,p_revision integer) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r public.pf_visit_requests; stamp timestamptz;
begin
  perform public.pf_require_admin();
  select * into r from public.pf_visit_requests where id=p_id for update;
  stamp := clock_timestamp();
  if not found or r.forgotten_at is not null or r.revision is distinct from p_revision then
    raise exception 'visit changed' using errcode='40001'; end if;
  if not public.pf_visit_is_finished(r.status,r.preferred_days,r.agreed_day,(stamp at time zone 'Asia/Seoul')::date) then
    raise exception 'visit in progress' using errcode='55000'; end if;
  update public.pf_visit_requests set phone=null,token_hash=null,forgotten_at=stamp,revision=revision+1 where id=r.id;
  insert into public.pf_visit_audit(request_id,event,by_staff) values(r.id,'forgotten',true);
  return true;
end $$;

-- Keep the 074 RPC names and response fields. The new booleans also signal that
-- the 075 action is installed; the public link and duplicate logic stay in 074.
create or replace function public.pf_admin_list_visits(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz := statement_timestamp(); today date := (stamp at time zone 'Asia/Seoul')::date;
begin
  perform public.pf_require_admin();
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id) from (
    select id,listing_id,listing_number,dong,transaction_type,amount,monthly,preferred_days,preferred_times,phone,
      status,agreed_day,agreed_time,reason,revision,created_at,
      public.pf_visit_is_finished(status,preferred_days,agreed_day,today) as can_forget,
      changed_at<=public.pf_visit_cutoff(stamp) as forget_review_due
    from public.pf_visit_requests where forgotten_at is null
    order by created_at desc,id limit 50 offset greatest(p_offset,0)) r),'[]'::jsonb);
end $$;

create or replace function public.pf_admin_visit_today() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz := statement_timestamp(); today date := (stamp at time zone 'Asia/Seoul')::date;
  cutoff timestamptz := public.pf_visit_cutoff(stamp);
begin
  perform public.pf_require_admin();
  return (select jsonb_build_array(
    count(*) filter(where changed_at>cutoff and status='new' and exists(select from unnest(preferred_days) d where d>=today)),
    count(*) filter(where changed_at>cutoff and status='confirmed' and agreed_day=today),
    count(*) filter(where changed_at<=cutoff))
    from public.pf_visit_requests where forgotten_at is null);
end $$;

revoke all on function public.pf_visit_is_finished(text,date[],date,date),public.pf_admin_forget_visit(uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_forget_visit(uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
