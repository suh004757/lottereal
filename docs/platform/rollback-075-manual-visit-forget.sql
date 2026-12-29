-- Restore 074 RPC behavior. Already-forgotten information cannot be recovered.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';

create or replace function public.pf_admin_list_visits(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  perform public.pf_require_admin();
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id) from (
    select id,listing_id,listing_number,dong,transaction_type,amount,monthly,preferred_days,preferred_times,phone,
      status,agreed_day,agreed_time,reason,revision,created_at
    from public.pf_visit_requests where forgotten_at is null and changed_at>public.pf_visit_cutoff(statement_timestamp())
    order by created_at desc,id limit 50 offset greatest(p_offset,0)) r),'[]'::jsonb);
end $$;

create or replace function public.pf_admin_visit_today() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  perform public.pf_require_admin();
  return (select jsonb_build_array(count(*) filter(where status='new' and exists(select from unnest(preferred_days) d where d>=today)),
    count(*) filter(where status='confirmed' and agreed_day=today)) from public.pf_visit_requests
    where forgotten_at is null and changed_at>public.pf_visit_cutoff(statement_timestamp()) and status in ('new','confirmed'));
end $$;

create or replace function public.pf_visit_forget(p_commit boolean default false) returns bigint
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz := clock_timestamp(); affected bigint;
begin
  if p_commit is not true then
    return (select count(*) from public.pf_visit_requests where forgotten_at is null
      and changed_at<=public.pf_visit_cutoff(stamp));
  end if;
  update public.pf_visit_requests set phone=null,token_hash=null,forgotten_at=stamp
    where forgotten_at is null and changed_at<=public.pf_visit_cutoff(stamp);
  get diagnostics affected=row_count;
  return affected;
end $$;

revoke all on function public.pf_visit_forget(boolean) from public,anon,authenticated,service_role;
grant execute on function public.pf_visit_forget(boolean) to service_role;
drop function if exists public.pf_admin_forget_visit(uuid,integer);
drop function if exists public.pf_visit_is_finished(text,date[],date,date);
notify pgrst,'reload schema';
commit;
