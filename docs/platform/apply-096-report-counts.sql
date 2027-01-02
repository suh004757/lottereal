-- 096: report counts without visitor fingerprints. Requires 080 and market_reports.
begin;
alter table public.pf_site_daily drop constraint pf_site_daily_event_check;
alter table public.pf_site_daily add constraint pf_site_daily_event_check
  check (event in ('visit','listing','price','seek_open','owner_open','phone','report_open','report_read','report_action'));

-- Keep the legacy listing/price path and its permissions isolated from report events.
alter function public.pf_count_event(text,text,text) rename to pf_count_event_080;
revoke all on function public.pf_count_event_080(text,text,text) from public,anon,authenticated,service_role;

create function public.pf_count_event(p_event text,p_listing text,p_source text) returns void
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare
  report_id uuid;
begin
  if p_event in ('report_open','report_read','report_action') then
    if p_source is not null or p_listing is null or length(p_listing)>200
      or p_listing !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then return; end if;
    if auth.uid() is not null and auth.jwt()->'app_metadata'->>'role'='admin' then return; end if;

    select r.id into report_id from public.market_reports r
      where r.slug=p_listing and r.status='published';
    if report_id is null then return; end if;

    -- For report events the existing UUID slot holds the CMS report ID, and
    -- 'direct' is a fixed placeholder, not an acquisition channel.
    insert into public.pf_site_daily as a (day,event,listing_id,source,hits)
      values((clock_timestamp() at time zone 'Asia/Seoul')::date,p_event,report_id,'direct',1)
      on conflict(day,event,listing_id,source) do update set hits=a.hits+1;
    -- The article page shows view_count and the finder ranks by it.
    if p_event='report_open' then perform public.increment_report_view_count(p_listing); end if;
    return;
  end if;
  perform public.pf_count_event_080(p_event,p_listing,p_source);
end $$;
revoke all on function public.pf_count_event(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.pf_count_event(text,text,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
