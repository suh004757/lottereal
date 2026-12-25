begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regprocedure('public.pf_h1_display_valid(jsonb,text)') is null
    or to_regprocedure('public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text)') is null then
    raise exception 'H1 fields prerequisite missing: apply M1 first';
  end if;
end $$;

-- Keep the deployed M1 contract under a private name. Member listings call the
-- public validator after removing their extra keys, so that validator must keep
-- accepting this shape regardless of whether P2 is installed before or after H1.
create function public.pf_h1_legacy_display_valid(d jsonb, tx text) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare k text; n numeric; floor_value numeric; total_value numeric;
begin
  if jsonb_typeof(d) is distinct from 'object' or tx is null or tx not in ('매매','전세','월세') then return false; end if;
  if (d - array['location','area','use','total_floors','floor','move_in','rooms','baths','approved_on','parking','fee','fee_basis','direction','direction_basis']
         - case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end) <> '{}'::jsonb then return false; end if;
  foreach k in array array['location','use','fee_basis','direction','direction_basis'] loop
    if jsonb_typeof(d->k) is distinct from 'string' or d->>k <> btrim(d->>k)
       or char_length(d->>k) not between 1 and 160 or d->>k in ('미확인','확인 중','해당 없음','미정','-','–','—') then return false; end if;
  end loop;
  foreach k in array array['area','total_floors','floor','rooms','baths','parking','fee'] ||
    case tx when '매매' then array['price'] when '전세' then array['deposit'] else array['deposit','rent'] end loop
    if jsonb_typeof(d->k) is distinct from 'number' then return false; end if;
    n := (d->>k)::numeric;
    if n > 100000000000 or (k <> 'floor' and n < 0) or
      (k in ('area','price','rent') and n < 0.01) or (k = 'deposit' and tx = '전세' and n < 0.01) or
      (k in ('floor','total_floors','rooms','baths','parking') and (n <> trunc(n) or n > 100000)) then return false; end if;
  end loop;
  floor_value := (d->>'floor')::numeric; total_value := (d->>'total_floors')::numeric;
  if total_value not between 1 and 500 or floor_value < -100 or floor_value = 0 or floor_value > total_value then return false; end if;
  foreach k in array array['approved_on','move_in'] loop
    if jsonb_typeof(d->k) is distinct from 'string' then return false; end if;
    if k = 'move_in' and d->>k = '즉시' then continue; end if;
    if d->>k !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' or to_char((d->>k)::date,'YYYY-MM-DD') <> d->>k then return false; end if;
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end;
$$;
revoke all on function public.pf_h1_legacy_display_valid(jsonb,text) from public, anon, authenticated, service_role;

-- Exact server equivalent of memberLegalFacts: 지번, actual/banded floor,
-- parking basis, and itemised flat management fee use the same limits and keys.
-- 정액 관리비 비목별 금액과 확인 불가 표시는 회원 매물 규칙을 그대로 쓴다.
create function public.pf_h1_fields_display_valid(d jsonb, tx text) returns boolean
language plpgsql immutable set search_path = pg_catalog, public as $$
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
  if d->>'location' !~ '(잠실|신천|송파)동\s+(산\s*)?[0-9]+(-[0-9]+)?($|[^0-9-])'
    or d->>'location' ~ '(잠실|신천|송파)동\s+[0-9]+\s*동' or d->>'location' ~ '[0-9]\s*호($|[^가-힣])' then return false; end if;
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
$$;
revoke all on function public.pf_h1_fields_display_valid(jsonb,text) from public, anon, authenticated, service_role;

-- Compatibility contract: legacy snapshots and P2's stripped compatibility call
-- remain valid, while any payload carrying a new key must be completely valid.
create or replace function public.pf_h1_display_valid(d jsonb, tx text) returns boolean
language sql immutable set search_path = pg_catalog, public as $$
  select case when coalesce(d ?| array['floor_band','parking_basis','fee_items','fee_unitemized'], false)
    then public.pf_h1_fields_display_valid(d,tx)
    else public.pf_h1_legacy_display_valid(d,tx) end;
$$;
revoke all on function public.pf_h1_display_valid(jsonb,text) from public, anon, authenticated, service_role;

-- Own publication is stricter than legacy reads: every new verification must use
-- the enhanced rule even though old rows remain readable.
create or replace function public.admin_record_listing_verification(listing_id uuid, tier text, intake_channel text,
  listing_scope text, note text, transaction_type text, legal_display jsonb, verification_evidence jsonb, tenant_method text default null)
returns uuid language plpgsql security definer set search_path = pg_catalog, public, auth as $$
declare
  actor uuid := public.pf_require_admin();
  e jsonb := $8;
  k text;
  d date;
  today date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  consent boolean := false;
begin
  if $2 is null or $2 not in ('site_visit','owner_listed','tenant_listed') or not public.pf_h1_fields_display_valid($7,$6)
      or $3 is null or $3 not in ('방문','전화') or jsonb_typeof(e) is distinct from 'object' then
    raise exception 'mandatory advertising fields or evidence missing' using errcode = '22023';
  end if;
  if e->'office_verified' is distinct from 'true'::jsonb then raise exception 'registered office details not confirmed' using errcode = '22023'; end if;
  foreach k in array array['authority','requested_on','advertising_terms'] ||
    case $2 when 'site_visit' then array['visited_on','visitor','visit_scope','visit_evidence'] else array[]::text[] end loop
    if jsonb_typeof(e->k) is distinct from 'string' or char_length(e->>k) > 300 or char_length(btrim(e->>k)) = 0 then
      raise exception 'verification evidence missing' using errcode = '22023';
    end if;
    if k in ('requested_on','visited_on') then
      if e->>k !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then raise exception 'invalid evidence date' using errcode = '22023'; end if;
      d := (e->>k)::date;
      if d > today then raise exception 'future evidence date' using errcode = '22023'; end if;
    end if;
  end loop;
  if $2 = 'tenant_listed' then
    if $6 not in ('전세','월세') or $9 is null or $9 not in ('sublet','assignment','new_lease') then
      raise exception 'tenant transaction method required' using errcode = '22023';
    end if;
    if $9 in ('sublet','assignment') then
      consent := e->'landlord_consent' is not distinct from 'true'::jsonb;
      if not consent then raise exception 'landlord consent not confirmed' using errcode = '22023'; end if;
    elsif e->'landlord_instruction' is distinct from 'true'::jsonb or e->'price_confirmed' is distinct from 'true'::jsonb
       or e->'move_in_confirmed' is distinct from 'true'::jsonb then
      raise exception 'landlord instruction, price and move-in must be confirmed' using errcode = '22023';
    end if;
  elsif $9 is not null then raise exception 'unexpected tenant method' using errcode = '22023';
  end if;
  return public.pf_append_listing_verification($1,$2,$3,consent,$4,$5,$6,$7,e,$9);
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception 'invalid evidence date' using errcode = '22023';
end;
$$;
revoke all on function public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.admin_record_listing_verification(uuid,text,text,text,text,text,jsonb,jsonb,text) to authenticated;

create function public.pf_h1_fields_ready() returns boolean
language sql stable security definer set search_path = pg_catalog as $$ select true; $$;
revoke all on function public.pf_h1_fields_ready() from public, anon, authenticated, service_role;
grant execute on function public.pf_h1_fields_ready() to authenticated;

-- P2 compatibility is intentional in both orders. If installed already, its
-- validator must still accept the member shape through pf_h1_display_valid.
do $$ declare ok boolean; begin
  if to_regprocedure('public.pf_member_display_valid(jsonb,text)') is not null then
    execute $sql$select public.pf_member_display_valid(jsonb_build_object(
       'location','서울 송파구 잠실동 40, 단일동','area',39,'use','공동주택','floor',3,'total_floors',8,
       'move_in','즉시','rooms',2,'baths',1,'approved_on','2011-01-01','parking',1.2,
       'parking_basis','세대당','fee',0,'fee_basis','관리비 없음','direction','남향',
       'direction_basis','거실','deposit',0,'rent',90), '월세')$sql$ into ok;
    if ok is not true then raise exception 'P2 member compatibility check failed'; end if;
  end if;
end $$;

commit;
