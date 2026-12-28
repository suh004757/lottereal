begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
begin
  if to_regclass('public.pf_listing_requests') is null
     or (to_regprocedure('public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid)') is null
         and to_regprocedure('public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid,text)') is null) then
    raise exception '066 baseline differs';
  end if;
end $$;

alter table public.pf_listing_requests
  add column if not exists complex_name text check (complex_name is null or (char_length(complex_name) between 1 and 100 and btrim(complex_name) <> ''));
do $$ begin
  if exists (select from information_schema.columns where table_schema='public' and table_name='pf_listing_requests'
    and column_name='area_m2' and numeric_precision=7 and numeric_scale=2) then
    alter table public.pf_listing_requests alter column area_m2 type numeric(11,6) using area_m2::numeric(11,6);
  elsif not exists (select from information_schema.columns where table_schema='public' and table_name='pf_listing_requests'
    and column_name='area_m2' and numeric_precision=11 and numeric_scale=6) then
    raise exception '066 area type differs';
  end if;
end $$;
grant insert (complex_name) on public.pf_listing_requests to anon;

drop function if exists public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid);
create or replace function public.pf_submit_listing_request_with_status(
  p_transaction_type text,p_property_type text,p_address_text text,p_district text,
  p_price_manwon bigint,p_deposit_manwon bigint,p_monthly_rent_manwon bigint,
  p_available_from date,p_area_m2 numeric,p_description text,p_owner_name text,p_owner_phone text,
  p_owner_role text,p_privacy_consent boolean,p_brokerage_consent boolean,p_seek_public_id uuid default null,
  p_complex_name text default null
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid; result jsonb := jsonb_build_object('token',null);
begin
  if not has_column_privilege('anon','public.pf_listing_requests','transaction_type','INSERT') then
    raise insufficient_privilege using message='request submission unavailable';
  end if;
  insert into public.pf_listing_requests(transaction_type,property_type,address_text,district,
    price_manwon,deposit_manwon,monthly_rent_manwon,available_from,area_m2,description,
    owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent,seek_public_id,complex_name)
  values (p_transaction_type,p_property_type,p_address_text,p_district,p_price_manwon,
    p_deposit_manwon,p_monthly_rent_manwon,p_available_from,p_area_m2,p_description,
    p_owner_name,p_owner_phone,p_owner_role,p_privacy_consent,p_brokerage_consent,p_seek_public_id,p_complex_name)
  returning id into target;
  begin result := public.pf_request_status_issue_internal('owner',target,null);
  exception when others then result := jsonb_build_object('token',null); end;
  return result;
end;
$$;
revoke all on function public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid,text)
  to anon,authenticated;

commit;
