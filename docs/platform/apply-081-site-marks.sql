-- Lets an administrator see and clear yesterday's duplicate-check values.
-- Requires 080. Creates no schedule and never touches the daily totals.
begin;
create or replace function public.pf_admin_site_marks(p_clear boolean default false) returns integer
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare
  today date := (clock_timestamp() at time zone 'Asia/Seoul')::date;
begin
  perform public.pf_require_admin();
  -- Same lock as pf_count_event, so today's values can never be cleared by a race.
  if p_clear then perform pg_advisory_xact_lock(80680,1); end if;
  if not exists (select from public.pf_site_day_secret s where s.day<today) then return 0; end if;
  if not coalesce(p_clear,false) then return 1; end if;
  delete from public.pf_site_seen where true;
  delete from public.pf_site_day_secret where day<today;
  return 0;
end $$;
revoke all on function public.pf_admin_site_marks(boolean) from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_site_marks(boolean) to authenticated;
notify pgrst,'reload schema';
commit;
