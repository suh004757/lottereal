-- Restore the unchanged pre-083 definitions. Do not delete data.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
-- Stop a concurrent publication or visit from crossing the downgrade check.
lock table public.pf_listing_verifications,public.pf_visit_requests in share row exclusive mode;
do $$ begin
  if exists(select 1 from public.pf_listing_verifications where transaction_type='단기임대')
    or exists(select 1 from public.pf_visit_requests where transaction_type='단기임대') then
    raise exception '083 rollback refused: short-stay verification or visit exists';
  end if;
end $$;

create or replace function public.pf_visit_offer(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('transaction_type',v.transaction_type,
    'dong',substring(v.legal_display->>'location' from '(?<![가-힣])[가-힣]+[0-9]{0,2}동(?![가-힣])'),
    'listing_number',n.listing_number,
    'amount',case v.transaction_type when '매매' then v.legal_display->>'price'
      when '전세' then coalesce(v.legal_display->>'deposit',v.legal_display->>'price') else v.legal_display->>'deposit' end,
    'monthly',v.legal_display->'rent')
  from public.property_listings p join public.pf_public_listing_verifications_h1 v on p.id=v.listing_id
    left join public.pf_public_listing_numbers n on n.listing_id=p.id
  where p.id=p_id and p.closed_at is null and p.admin_deleted_at is null
    and v.tier in ('owner_listed','site_visit','tenant_listed','ad_unconfirmed')
    and public.pf_imported_ad_public_visible(p_id)
  limit 1;
$$;

create or replace view public.pf_public_listing_verifications_h1 with (security_barrier=true) as
  select v.listing_id,v.tier,v.listing_scope,v.verified_at,v.transaction_type,v.legal_display,v.tenant_method,
    case when v.tier='ad_unconfirmed' then '{}'::jsonb else coalesce((select jsonb_object_agg(e.field,jsonb_build_object(
      'source','국토교통부 건축물대장','checked_on',(e.checked_at at time zone 'Asia/Seoul')::date))
      from public.pf_listing_official_field_evidence e
      where e.verification_id=v.id and e.verified_location=v.legal_display->>'location'
        and e.listing_address is not distinct from (select p.address from public.property_listings p where p.id=v.listing_id)
        and e.official_value=v.legal_display->e.field
        and (e.field<>'parking' or v.legal_display->>'parking_basis'='건축물대장상 총')),'{}'::jsonb) end as official_field_evidence,
    case when v.tier in ('owner_listed','site_visit','tenant_listed') and pub.listing_id is not null then 'owner_confirmed' else pub.stage end as publication_stage,
    coalesce((select jsonb_object_agg(fp.field,jsonb_strip_nulls(jsonb_build_object(
      'source',case fp.source when 'register' then '국토교통부 건축물대장' else '외부 광고' end,
      'observed_on',(fp.observed_at at time zone 'Asia/Seoul')::date,
      'owner_confirmed_on',(case when v.tier in ('owner_listed','site_visit')
        then v.verified_at else pub.owner_confirmed_at end at time zone 'Asia/Seoul')::date)) order by fp.field)
      from public.pf_imported_ad_field_provenance fp
      where fp.imported_listing_id=pub.imported_listing_id and pub.verification_id=v.id),'{}'::jsonb) as imported_field_provenance
  from public.pf_listing_verifications v
  left join public.pf_imported_ad_publications pub on pub.listing_id=v.listing_id
  where public.pf_verification_is_visible(v.id,v.listing_id)
    -- Admins can still open an expired home, so its recheck label must come with it.
    and (public.pf_imported_ad_public_visible(v.listing_id) or (v.tier='ad_unconfirmed'
      and current_setting('role',true)='authenticated' and auth.uid() is not null and coalesce(auth.jwt()->'app_metadata'->>'role'='admin',false)))
    and (pub.listing_id is null or exists(select from public.property_listings p where p.id=v.listing_id and p.admin_deleted_at is null))
    and coalesce(v.legal_display->>'location','') !~ '[0-9][[:space:]]*호($|실|[^가-힣])';

create or replace function public.pf_h1_display_valid(d jsonb, tx text) returns boolean
language sql immutable set search_path = pg_catalog, public as $$
  select case when coalesce(d ?| array['floor_band','parking_basis','fee_items','fee_unitemized'], false)
    then public.pf_h1_fields_display_valid(d,tx)
    else public.pf_h1_legacy_display_valid(d,tx) end;
$$;

CREATE OR REPLACE FUNCTION public.pf_h1_fields_display_valid(d jsonb, tx text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare k text; v jsonb; fee numeric; total numeric := 0; basis text;
begin
  if jsonb_typeof(d) is distinct from 'object' then return false; end if;
  if d ? 'floor_band' and (d ? 'floor' or jsonb_typeof(d->'floor_band') <> 'string' or d->>'floor_band' not in ('저층','중층','고층')) then return false; end if;
  if jsonb_typeof(d->'parking_basis') is distinct from 'string' or d->>'parking_basis' not in ('세대당','건축물대장상 총')
    or jsonb_typeof(d->'parking') is distinct from 'number' then return false; end if;
  if (d->>'parking')::numeric < 0 or (d->>'parking_basis' = '세대당' and (d->>'parking')::numeric > 100)
    or (d->>'parking_basis' <> '세대당' and ((d->>'parking')::numeric <> trunc((d->>'parking')::numeric) or (d->>'parking')::numeric > 100000)) then return false; end if;
  if not public.pf_h1_legacy_display_valid((d - array['floor_band','parking_basis','fee_items','fee_unitemized']) || '{"parking":0}'::jsonb
    || case when d ? 'floor_band' then '{"floor":1}'::jsonb else '{}'::jsonb end, tx) then return false; end if;
  if d->>'location' !~ '[가-힣]+[0-9]{0,2}동\s+(산\s*)?[0-9]+(-[0-9]+)?($|[^0-9-])'
    or d->>'location' ~ '[가-힣]+[0-9]{0,2}동\s+[0-9]+\s*동' or d->>'location' ~ '[0-9]\s*호($|[^가-힣])' then return false; end if;
  fee := (d->>'fee')::numeric; basis := d->>'fee_basis';
  if basis not in ('정액 관리비','사용량에 따라 부과','관리비 없음') or (basis = '관리비 없음') <> (fee = 0) then return false; end if;
  if d ? 'fee_unitemized' and (d->'fee_unitemized' <> 'true'::jsonb or d ? 'fee_items' or basis <> '정액 관리비') then return false; end if;
  if d ? 'fee_items' then
    if jsonb_typeof(d->'fee_items') <> 'object' or d->'fee_items' = '{}'::jsonb or basis <> '정액 관리비' then return false; end if;
    for k, v in select * from jsonb_each(d->'fee_items') loop
      if k not in ('공용','전기','수도','가스','난방','인터넷','TV','기타') or jsonb_typeof(v) <> 'number' then return false; end if;
      if (v#>>'{}')::numeric < 0 then return false; end if;
      total := total + (v#>>'{}')::numeric;
    end loop;
    if total > fee then return false; end if;
  elsif basis = '정액 관리비' and fee >= 10 and not d ? 'fee_unitemized' then return false;
  end if;
  return true;
end;
$function$;
drop function if exists public.pf_h1_short_stay_display_valid(jsonb);
commit;
