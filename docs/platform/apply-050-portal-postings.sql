-- 050: private admin portal-posting history and on-read lifecycle reminders.
-- SQL Editor only. The first transaction is a read-only preflight; apply once after 048.
begin;
set transaction read only;
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.property_listings') is null
     or to_regprocedure('public.pf_require_admin()') is null then
    raise exception '050 prerequisite missing: property_listings or pf_require_admin';
  end if;
  if not exists (
    select from pg_catalog.pg_attribute
     where attrelid = 'public.property_listings'::regclass
       and attname in ('id','title','description','price','deposit','monthly_rent','property_type','closed_at','admin_deleted_at')
       and not attisdropped
    having count(*) = 9
  ) then
    raise exception '050 property_listings shape differs from the supported reminder source';
  end if;
  if to_regclass('public.pf_portal_posting_history') is not null
     or to_regprocedure('public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text)') is not null
     or to_regprocedure('public.pf_portal_url_valid(text,text)') is not null
     or to_regprocedure('public.admin_list_portal_postings(uuid)') is not null
     or to_regprocedure('public.admin_save_portal_posting(uuid,text,text,text,text,boolean)') is not null then
    raise exception '050 already or partially applied';
  end if;
end $$;
commit;

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('public.pf_portal_posting_history') is not null
     or to_regprocedure('public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text)') is not null
     or to_regprocedure('public.pf_portal_url_valid(text,text)') is not null
     or to_regprocedure('public.admin_list_portal_postings(uuid)') is not null
     or to_regprocedure('public.admin_save_portal_posting(uuid,text,text,text,text,boolean)') is not null then
    raise exception '050 already or partially applied';
  end if;
end $$;

create function public.pf_portal_url_valid(p_portal text, p_url text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_url is null or (char_length(p_url) <= 2048 and strpos(p_url, chr(92)) = 0 and case p_portal
    when 'zigbang' then p_url ~ '^https://(?:ceo|www)[.]zigbang[.]com(?:/[^[:space:]#?]*)?(?:[?][^[:space:]#]*)?$'
    when 'dabang' then p_url ~ '^https://(?:pro|www)[.]dabangapp[.]com(?:/[^[:space:]#?]*)?(?:[?][^[:space:]#]*)?$'
    when 'naver' then p_url ~ '^https://(?:landad|m[.]land|new[.]land)[.]naver[.]com(?:/[^[:space:]#?]*)?(?:[?][^[:space:]#]*)?$'
    else false
  end)
$$;

create function public.pf_portal_listing_fingerprint(
  p_price numeric, p_deposit numeric, p_monthly_rent numeric,
  p_property_type text, p_description text
) returns text language sql immutable set search_path = pg_catalog as $$
  select pg_catalog.md5(pg_catalog.jsonb_build_object(
    'price', p_price, 'deposit', p_deposit, 'monthly_rent', p_monthly_rent,
    'property_type', p_property_type, 'description', p_description
  )::text)
$$;

create table public.pf_portal_posting_history (
  id bigint generated always as identity primary key,
  listing_id uuid not null,
  portal text not null check (portal in ('zigbang','dabang','naver')),
  action text not null check (action in ('posted','updated','removed')),
  listing_number text check (listing_number is null or char_length(btrim(listing_number)) between 1 and 100),
  listing_url text,
  listing_fingerprint text,
  joint_confirmed_by uuid,
  joint_confirmed_on date,
  actor_id uuid not null,
  acted_on date not null default current_date,
  acted_at timestamptz not null default now(),
  constraint pf_portal_posting_url_safe check (public.pf_portal_url_valid(portal, listing_url)),
  constraint pf_portal_posting_joint_shape check (
    (action in ('posted','updated') and joint_confirmed_by is not null and joint_confirmed_on is not null and listing_fingerprint is not null)
    or (action = 'removed' and joint_confirmed_by is null and joint_confirmed_on is null)
  )
);
create index pf_portal_posting_history_latest
  on public.pf_portal_posting_history(listing_id, portal, id desc);

alter table public.pf_portal_posting_history enable row level security;
alter table public.pf_portal_posting_history force row level security;
revoke all on table public.pf_portal_posting_history from public, anon, authenticated, service_role;
revoke all on sequence public.pf_portal_posting_history_id_seq from public, anon, authenticated, service_role;

create function public.admin_list_portal_postings(p_listing_id uuid default null)
returns table (
  listing_id uuid, portal text, state text, posted_at timestamptz,
  listing_number text, listing_url text, listing_title text
)
language plpgsql stable security definer set search_path = pg_catalog, public, auth as $$
begin
  perform public.pf_require_admin();
  return query
  with latest as (
    select distinct on (h.listing_id, h.portal)
      h.listing_id, h.portal, h.action, h.acted_at, h.listing_number,
      h.listing_url, h.listing_fingerprint,
      (select max(posted.acted_at)
         from public.pf_portal_posting_history posted
        where posted.listing_id = h.listing_id and posted.portal = h.portal
          and posted.action = 'posted') as posted_at
    from public.pf_portal_posting_history h
    where p_listing_id is null or h.listing_id = p_listing_id
    order by h.listing_id, h.portal, h.id desc
  ), classified as (
    select h.*,
      case
        when h.action = 'removed' then 'removed'
        when p.id is null or p.closed_at is not null or p.admin_deleted_at is not null then 'remove'
        when h.listing_fingerprint is distinct from public.pf_portal_listing_fingerprint(
          p.price, p.deposit, p.monthly_rent, p.property_type, p.description
        ) then 'update'
        else 'posted'
      end as computed_state
    from latest h
    left join public.property_listings p on p.id = h.listing_id
  )
  select c.listing_id, c.portal, c.computed_state, c.posted_at,
         c.listing_number, c.listing_url, '매물'::text
  from classified c
  where p_listing_id is not null or c.computed_state in ('update','remove')
  order by c.acted_at, c.listing_id, c.portal;
end;
$$;

create function public.admin_save_portal_posting(
  p_listing_id uuid, p_portal text, p_action text,
  p_listing_number text default null, p_listing_url text default null,
  p_joint_confirmed boolean default false
) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  listing_row public.property_listings;
  prior public.pf_portal_posting_history;
  saved_number text := nullif(btrim(p_listing_number), '');
  saved_url text := nullif(btrim(p_listing_url), '');
begin
  if p_listing_id is null or p_portal is null or p_portal not in ('zigbang','dabang','naver')
     or p_action is null or p_action not in ('posted','updated','removed') then
    raise exception 'listing, supported portal, and supported action required' using errcode = '22023';
  end if;
  if saved_number is not null and char_length(saved_number) > 100 then
    raise exception 'listing number is too long' using errcode = '22023';
  end if;
  if not public.pf_portal_url_valid(p_portal, saved_url) then
    raise exception 'listing URL must use the portal company HTTPS host' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_listing_id::text), pg_catalog.hashtext(p_portal));
  select h.* into prior from public.pf_portal_posting_history h
   where h.listing_id = p_listing_id and h.portal = p_portal
   order by h.id desc limit 1;

  if p_action in ('posted','updated') then
    if p_joint_confirmed is not true then
      raise exception 'joint-brokerage permission confirmation required' using errcode = '23514';
    end if;
    select p.* into listing_row from public.property_listings p where p.id = p_listing_id for share;
    if not found then raise no_data_found using message = 'listing not found'; end if;
    if listing_row.closed_at is not null or listing_row.admin_deleted_at is not null then
      raise exception 'inactive listing cannot be posted' using errcode = '23514';
    end if;
    if p_action = 'updated' and (prior.id is null or prior.action = 'removed') then
      raise exception 'portal posting must exist before update' using errcode = '23514';
    end if;
  elsif prior.id is null or prior.action = 'removed' then
    raise exception 'active portal posting required before removal' using errcode = '23514';
  end if;

  insert into public.pf_portal_posting_history(
    listing_id, portal, action, listing_number, listing_url, listing_fingerprint,
    joint_confirmed_by, joint_confirmed_on, actor_id, acted_on, acted_at
  ) values (
    p_listing_id, p_portal, p_action,
    coalesce(saved_number, prior.listing_number), coalesce(saved_url, prior.listing_url),
    case when p_action = 'removed' then prior.listing_fingerprint
         else public.pf_portal_listing_fingerprint(listing_row.price, listing_row.deposit,
                listing_row.monthly_rent, listing_row.property_type, listing_row.description) end,
    case when p_action in ('posted','updated') then actor end,
    case when p_action in ('posted','updated') then (now() at time zone 'Asia/Seoul')::date end,
    actor, (now() at time zone 'Asia/Seoul')::date, now()
  );
end;
$$;

revoke all on function public.pf_portal_url_valid(text,text),
  public.pf_portal_listing_fingerprint(numeric,numeric,numeric,text,text),
  public.admin_list_portal_postings(uuid),
  public.admin_save_portal_posting(uuid,text,text,text,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_portal_postings(uuid),
  public.admin_save_portal_posting(uuid,text,text,text,text,boolean)
  to authenticated;
commit;
