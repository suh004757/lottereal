begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$
declare request_id uuid; stored record;
begin
  if not exists (select from information_schema.columns where table_schema='public' and table_name='pf_listing_requests'
                 and column_name='area_m2' and numeric_precision = 11 and numeric_scale = 6)
     or not exists (select from information_schema.columns where table_schema='public' and table_name='pf_listing_requests'
                    and column_name='complex_name' and data_type='text')
     or to_regprocedure('public.pf_submit_listing_request_with_status(text,text,text,text,bigint,bigint,bigint,date,numeric,text,text,text,text,boolean,boolean,uuid,text)') is null
     or not has_column_privilege('anon','public.pf_listing_requests','complex_name','INSERT') then
    raise exception '066 schema verification failed';
  end if;

  insert into public.pf_listing_requests(transaction_type,property_type,address_text,district,deposit_manwon,area_m2,
    owner_name,owner_phone,owner_role,privacy_consent,brokerage_consent,complex_name)
  values ('전세','아파트','검증용 송파구 잠실동 1','잠실동',50000,84.123456,'검증','000000000',
    '소유자',true,true,'잠실엘스') returning id into request_id;
  select area_m2,complex_name into stored from public.pf_listing_requests where id=request_id;
  if stored.area_m2 is distinct from 84.123456::numeric or stored.complex_name is distinct from '잠실엘스' then
    raise exception '066 request round trip failed';
  end if;
  raise notice '066 request complex/area verify: ok';
end $$;

rollback;
