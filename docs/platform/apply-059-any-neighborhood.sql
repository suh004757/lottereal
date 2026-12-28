-- 059: listings are no longer limited to three neighbourhoods; the lot number stays required.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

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

CREATE OR REPLACE FUNCTION public.pf_member_display_valid(d jsonb, tx text)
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
  if not public.pf_h1_display_valid((d - array['floor_band','parking_basis','fee_items','fee_unitemized','fee_includes']) || '{"parking":0}'::jsonb
    || case when d ? 'floor_band' then '{"floor":1}'::jsonb else '{}'::jsonb end, tx) then return false; end if;
  if d->>'location' !~ '[가-힣]+[0-9]{0,2}동\s+(산\s*)?[0-9]+(-[0-9]+)?($|[^0-9-])'
    or d->>'location' ~ '[가-힣]+[0-9]{0,2}동\s+[0-9]+\s*동' or d->>'location' ~ '[0-9]\s*호($|[^가-힣])' then return false; end if;
  -- Apartments must name the building ("단일동" for a one-building complex).
  if d->>'use' ~ '(아파트|공동주택)' and d->>'location' !~ '동\s+(산\s*)?[0-9]+(-[0-9]+)?[^0-9-].*[0-9A-Za-z가-힣]\s*동($|[^가-힣])' then return false; end if;
  fee := (d->>'fee')::numeric; basis := d->>'fee_basis';
  if basis not in ('정액 관리비','사용량에 따라 부과','관리비 없음') or (basis = '관리비 없음') <> (fee = 0) then return false; end if;
  if d ? 'fee_unitemized' and (d->'fee_unitemized' <> 'true'::jsonb or d ? 'fee_items' or basis <> '정액 관리비') then return false; end if;
  -- A metered fee names what it covers; no per-item amounts are asked.
  if (basis = '사용량에 따라 부과') <> (d ? 'fee_includes') then return false; end if;
  if d ? 'fee_includes' then
    if jsonb_typeof(d->'fee_includes') <> 'array' or jsonb_array_length(d->'fee_includes') = 0
      or exists(select from jsonb_array_elements(d->'fee_includes') as x(v) where jsonb_typeof(x.v) <> 'string'
        or x.v#>>'{}' not in ('공용','전기','수도','가스','난방','인터넷','TV','기타'))
      or (select count(*) <> count(distinct x.v) from jsonb_array_elements(d->'fee_includes') as x(v)) then return false; end if;
  end if;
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
commit;
