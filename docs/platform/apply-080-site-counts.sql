-- 080: daily, consent-gated site counts. Requires 079 and public listing visibility from 071/072.
begin;
create table if not exists public.pf_site_daily (
  day date not null,
  event text not null check (event in ('visit','listing','price','seek_open','owner_open','phone')),
  listing_id uuid not null,
  source text not null check (source in ('google','naver','zigbang','kakao','price','site','other','direct')),
  hits bigint not null check (hits > 0),
  primary key (day,event,listing_id,source)
);
create table if not exists public.pf_site_day_secret (
  singleton boolean primary key check (singleton),
  day date not null,
  salt bytea not null check (octet_length(salt)=32)
);
create table if not exists public.pf_site_seen (
  visitor_hash bytea not null check (octet_length(visitor_hash)=32),
  event text not null,
  listing_id uuid not null,
  primary key (visitor_hash,event,listing_id)
);
do $$
declare t text;
begin
  foreach t in array array['pf_site_daily','pf_site_day_secret','pf_site_seen'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('alter table public.%I force row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  end loop;
end $$;

create or replace function public.pf_count_event(p_event text,p_listing text,p_source text) returns void
language plpgsql volatile security definer set search_path=pg_catalog as $$
declare
  d date;
  day_saved date;
  salt_saved bytea;
  headers jsonb;
  ip text;
  agent text;
  fingerprint bytea;
  no_listing constant uuid := '00000000-0000-0000-0000-000000000000';
  listing uuid := no_listing;
begin
  -- One short transaction lock covers rotation, dedup, quota and the rollup.
  perform pg_advisory_xact_lock(80680,1);
  d := (clock_timestamp() at time zone 'Asia/Seoul')::date;
  select s.day,s.salt into day_saved,salt_saved from public.pf_site_day_secret s;
  if day_saved is distinct from d then
    delete from public.pf_site_seen where true;
    delete from public.pf_site_day_secret where true;
    salt_saved := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
    insert into public.pf_site_day_secret values(true,d,salt_saved);
  end if;

  if p_event is null or p_event not in ('visit','listing','price','seek_open','owner_open','phone')
    or p_source is null or p_source not in ('google','naver','zigbang','kakao','price','site','other','direct') then return; end if;
  if auth.uid() is not null and auth.jwt()->'app_metadata'->>'role'='admin' then return; end if;
  if p_listing is not null then
    if p_event not in ('listing','phone') or p_listing !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return; end if;
    listing := p_listing::uuid;
    if listing=no_listing or not (
      exists (select from public.pf_public_listing_numbers n
        join public.pf_public_listing_verifications_h1 v using(listing_id) where n.listing_id=listing)
      or exists (select from public.pf_public_member_listings m where m.id=listing)
    ) then return; end if;
  elsif p_event='listing' then return;
  end if;

  begin
    headers := nullif(current_setting('request.headers',true),'')::jsonb;
    ip := headers->>'cf-connecting-ip';
    agent := coalesce(headers->>'user-agent','');
    if ip is null or length(ip)>45 or ip !~ '^[0-9A-Fa-f:.]+$' or octet_length(agent)>2048
      or agent ~* '(bot|crawl|spider|headless|lighthouse|curl|python-|slurp|yandex|baiduspider|facebookexternalhit|google-inspectiontool|naverbot|daumoa)' then return; end if;
    ip := host(ip::inet);
  exception when invalid_text_representation then
    return;
  end;
  fingerprint := sha256(salt_saved || inet_send(ip::inet) || convert_to(agent,'UTF8'));
  if (select count(*) from public.pf_site_seen s where s.visitor_hash=fingerprint)>=60 then return; end if;
  insert into public.pf_site_seen values(fingerprint,p_event,listing) on conflict do nothing;
  if not found then return; end if;
  insert into public.pf_site_daily as a values(d,p_event,listing,p_source,1)
    on conflict(day,event,listing_id,source) do update set hits=a.hits+1;
end $$;

create or replace function public.pf_admin_site_counts(p_days integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  since date;
  prev date;
  goal_start constant date := date '2026-12-29';
  goal_end constant date := date '2027-03-28';
begin
  perform public.pf_require_admin();
  if p_days is null or p_days not in (7,28) then raise exception 'invalid period' using errcode='22023'; end if;
  since := today-p_days+1;
  prev := since-p_days;
  return (
    with daily as (
      select * from public.pf_site_daily where day between prev and today
    ), requests as (
      select 'seek' as kind,(created_at at time zone 'Asia/Seoul')::date as day,true as valid
      from public.pf_seek_requests
      union all
      select 'owner',(created_at at time zone 'Asia/Seoul')::date,status<>'rejected'
      from public.pf_listing_requests where source='platform-request'
      union all
      select 'viewing',(created_at at time zone 'Asia/Seoul')::date,status<>'cancelled'
      from public.pf_visit_requests
    ), events as (
      select event as key,coalesce(sum(hits) filter (where day>=since),0) as current,
        coalesce(sum(hits) filter (where day<since),0) as previous
      from daily group by event
    ), request_totals as (
      select kind as key,count(*) filter (where day>=since) as current,count(*) filter (where day<since) as previous
      from requests where day between prev and today group by kind
    ), sources as (
      select source, jsonb_object_agg(event,jsonb_build_object('current',current,'previous',previous)) as counts
      from (select source,event,coalesce(sum(hits) filter (where day>=since),0) as current,
        coalesce(sum(hits) filter (where day<since),0) as previous from daily group by source,event) s
      group by source
    ), listings as (
      select d.listing_id,n.listing_number,coalesce(sum(d.hits) filter (where d.day>=since),0) as current,
        coalesce(sum(d.hits) filter (where d.day<since),0) as previous
      from daily d left join public.pf_listing_numbers_072 n using(listing_id)
      where d.event='listing' group by d.listing_id,n.listing_number
      having sum(d.hits) filter (where d.day>=since)>0
      order by current desc,d.listing_id limit 10
    ), seek_sources as (
      select source,coalesce(sum(requests) filter (where day>=since),0) as current,
        coalesce(sum(requests) filter (where day<since),0) as previous
      from public.pf_seek_source_daily where day between prev and today group by source
    )
    select jsonb_build_object(
      'events',coalesce((select jsonb_object_agg(key,jsonb_build_object('current',current,'previous',previous)) from events),'{}'),
      'requests',coalesce((select jsonb_object_agg(key,jsonb_build_object('current',current,'previous',previous)) from request_totals),'{}'),
      'sources',coalesce((select jsonb_object_agg(source,counts) from sources),'{}'),
      'listings',coalesce((select jsonb_agg(to_jsonb(l) order by l.current desc,l.listing_id) from listings l),'[]'),
      'seek_sources',coalesce((select jsonb_object_agg(source,jsonb_build_object('current',current,'previous',previous)) from seek_sources),'{}'),
      'goal',jsonb_build_object('until',goal_end,
        'applications',(select count(*) from requests where valid and day between goal_start and least(today,goal_end)),
        'viewings',(select count(*) from public.pf_visit_requests r where r.status='confirmed'
          and r.agreed_day between goal_start and least(today,goal_end)),
        'listings',(select count(*) from public.pf_public_listing_numbers n
          join public.pf_public_listing_verifications_h1 v using(listing_id)
          cross join lateral (select min(h.verified_at) as first_publication from public.pf_listing_verifications h
            where h.listing_id=n.listing_id and h.tier in ('owner_listed','site_visit','tenant_listed')
              and not exists (select from public.pf_imported_ad_publications i where i.listing_id=n.listing_id)) first
          where (first.first_publication at time zone 'Asia/Seoul')::date between goal_start and least(today,goal_end))))
  );
end $$;
revoke all on function public.pf_count_event(text,text,text),public.pf_admin_site_counts(integer) from public,anon,authenticated,service_role;
grant execute on function public.pf_count_event(text,text,text) to anon,authenticated;
grant execute on function public.pf_admin_site_counts(integer) to authenticated;
notify pgrst,'reload schema';
commit;
