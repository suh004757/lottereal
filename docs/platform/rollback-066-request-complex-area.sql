begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Restore the previous intake interface; keep recorded fields and precision.
drop function if exists public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid,text);
create or replace function public.pf_submit_listing_request_with_status(
  p_transaction_type text,p_property_type text,p_address_text text,p_district text,
  p_price_manwon bigint,p_deposit_manwon bigint,p_monthly_rent_manwon bigint,
  p_available_from date,p_area_m2 numeric,p_description text,p_owner_name text,p_owner_phone text,
  p_owner_role text,p_privacy_consent boolean,p_brokerage_consent boolean,p_seek_public_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare target uuid; result jsonb := jsonb_build_object('token',null);
begin
  if not has_column_privilege('anon','public.pf_listing_requests','transaction_type','INSERT') then
    raise insufficient_privilege using message='request submission unavailable';
  end if;
  insert into public.pf_listing_requests(transaction_type,property_type,address_text,district,
    price_manwon,deposit_manwon,monthly_rent_manwon,available_from,area_m2,description,
    owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent,seek_public_id)
  values (p_transaction_type,p_property_type,p_address_text,p_district,p_price_manwon,
    p_deposit_manwon,p_monthly_rent_manwon,p_available_from,p_area_m2,p_description,
    p_owner_name,p_owner_phone,p_owner_role,p_privacy_consent,p_brokerage_consent,p_seek_public_id)
  returning id into target;
  begin result := public.pf_request_status_issue_internal('owner',target,null);
  exception when others then result := jsonb_build_object('token',null); end;
  return result;
end;
$$;
revoke all on function public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid)
  to anon,authenticated;

revoke insert (complex_name) on public.pf_listing_requests from anon;

commit;
