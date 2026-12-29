-- 072: 영구 발급 장부와 공개용 읽기 뷰. 071 적용 후 실행합니다.
begin;
lock table public.property_listings in share row exclusive mode;

create table if not exists public.pf_listing_number_counters (
  bucket text primary key,
  last_number bigint not null check (last_number > 0)
);
create table if not exists public.pf_listing_number_ledger (
  listing_id uuid primary key,
  bucket text not null references public.pf_listing_number_counters(bucket),
  serial bigint not null check (serial > 0),
  unique(bucket,serial)
);
-- 매물이 삭제되어도 발급 장부는 남깁니다. 장부에서 매물로 이어지는 FK는 두지 않습니다.
alter table public.pf_listing_number_counters enable row level security;
alter table public.pf_listing_number_ledger enable row level security;
revoke all on public.pf_listing_number_counters,public.pf_listing_number_ledger from public,anon,authenticated,service_role;

create or replace function public.pf_listing_number_bucket(p_address text,p_district text) returns text
language sql immutable set search_path=pg_catalog as $$
  select coalesce(substring(p_address from '(?:^|[\s(])([가-힣]+[0-9]{0,2})동(?=\s|$|[,()])'),
    substring(p_district from '^\s*([가-힣]+[0-9]{0,2})동\s*$'),'잠실살이');
$$;

create or replace function public.pf_assign_listing_number(p_id uuid,p_address text,p_district text) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b text; n bigint;
begin
  if exists(select 1 from public.pf_listing_number_ledger where listing_id=p_id)
     or exists(select 1 from public.pf_imported_ad_publications where listing_id=p_id)
     or exists(select 1 from public.pf_imported_listings where listing_id=p_id or (listing_id is null and id=p_id)) then
    return;
  end if;
  b:=public.pf_listing_number_bucket(p_address,p_district);
  -- ON CONFLICT UPDATE는 같은 동의 카운터 행을 잠그고, 그 행의 최신 값에서 1을 더합니다.
  insert into public.pf_listing_number_counters as c(bucket,last_number) values(b,1)
  on conflict(bucket) do update set last_number=c.last_number+1 returning last_number into n;
  insert into public.pf_listing_number_ledger(listing_id,bucket,serial) values(p_id,b,n);
end $$;

create or replace function public.pf_listing_number_on_insert() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform public.pf_assign_listing_number(new.id,new.address,new.district);
  return new;
end $$;
revoke all on function public.pf_listing_number_bucket(text,text),public.pf_assign_listing_number(uuid,text,text),
  public.pf_listing_number_on_insert() from public,anon,authenticated,service_role;

drop trigger if exists pf_listing_number_072 on public.property_listings;
create trigger pf_listing_number_072 after insert on public.property_listings
  for each row execute function public.pf_listing_number_on_insert();
do $$ declare r record; begin
  for r in select id,address,district from public.property_listings order by created_at nulls last,id loop
    perform public.pf_assign_listing_number(r.id,r.address,r.district);
  end loop;
end $$;

-- 최신 광고만 읽습니다. 갱신 이력, 원문 주소, 직원/호수 열은 포함하지 않습니다.
create or replace view public.pf_listing_numbers_072 with (security_barrier=true) as
select l.id as listing_id,
       case when a.listing_id is not null or i.id is not null then coalesce(a.current_ad_ref,i.source_ref)
            else n.bucket||' '||n.serial||'번' end as listing_number,
       (a.listing_id is not null or i.id is not null) as is_imported
from public.property_listings l
left join public.pf_listing_number_ledger n on n.listing_id=l.id
left join public.pf_imported_ad_publications a on a.listing_id=l.id
left join lateral (
  select x.id,x.source_ref from public.pf_imported_listings x
  where x.id=a.imported_listing_id or x.listing_id=l.id or (x.listing_id is null and x.id=l.id)
  order by (x.id is not distinct from a.imported_listing_id) desc,x.imported_at desc,x.id
  limit 1
) i on true;
revoke all on public.pf_listing_numbers_072 from public,anon,authenticated,service_role;

create or replace view public.pf_public_listing_numbers with (security_barrier=true) as
select n.listing_id,n.listing_number,n.is_imported,
       replace(regexp_replace(n.listing_number,'번$',''),' ',':') as search_key
from public.pf_listing_numbers_072 n
join public.property_listings l on l.id=n.listing_id
where l.closed_at is null and l.admin_deleted_at is null and n.listing_number is not null
  and public.pf_imported_ad_public_visible(l.id);
revoke all on public.pf_public_listing_numbers from public,anon,authenticated,service_role;
grant select on public.pf_public_listing_numbers to anon,authenticated;

create or replace function public.pf_admin_listing_numbers(p_ids uuid[])
returns table(listing_id uuid,listing_number text,is_imported boolean)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  perform public.pf_require_admin();
  return query select n.listing_id,n.listing_number,n.is_imported from public.pf_listing_numbers_072 n
    where n.listing_id=any(p_ids) and n.listing_number is not null;
end $$;
revoke all on function public.pf_admin_listing_numbers(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.pf_admin_listing_numbers(uuid[]) to authenticated;

-- 예전 홈도 끝난 광고나 갱신 전 번호를 다시 공개하지 않도록 기존 응답에서 걸러냅니다.
do $$ begin
  if to_regprocedure('public.pf_external_inquiry_activity_before_072()') is null then
    alter function public.get_external_inquiry_activity() rename to pf_external_inquiry_activity_before_072;
  end if;
end $$;
revoke all on function public.pf_external_inquiry_activity_before_072() from public,anon,authenticated,service_role;
create or replace function public.get_external_inquiry_activity() returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  with activity as materialized (select public.pf_external_inquiry_activity_before_072() as body)
  select jsonb_set(body,'{items}',coalesce((
    select jsonb_agg(value order by ordinality)
    from jsonb_array_elements(body->'items') with ordinality
    where value->>'source'='zigbang' and exists (
      select 1 from public.pf_public_listing_numbers n
      where n.is_imported and n.listing_number=value->>'listing_number'
    )
  ),'[]'::jsonb)) from activity;
$$;
revoke all on function public.get_external_inquiry_activity() from public,anon,authenticated,service_role;
grant execute on function public.get_external_inquiry_activity() to anon,authenticated;
notify pgrst, 'reload schema';
commit;
