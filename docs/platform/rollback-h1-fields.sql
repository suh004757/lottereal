begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regprocedure('public.pf_h1_fields_ready()') is null
    or to_regprocedure('public.pf_h1_legacy_display_valid(jsonb,text)') is null
    or to_regprocedure('public.pf_h1_fields_display_valid(jsonb,text)') is null then
    raise exception 'H1 fields rollback refused: migration is not fully installed';
  end if;
end $$;

create or replace function public.pf_h1_display_valid(d jsonb, tx text) returns boolean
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
revoke all on function public.pf_h1_display_valid(jsonb,text) from public, anon, authenticated, service_role;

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
  if $2 is null or $2 not in ('site_visit','owner_listed','tenant_listed') or not public.pf_h1_display_valid($7,$6)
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

drop function public.pf_h1_fields_ready();
drop function public.pf_h1_fields_display_valid(jsonb,text);
drop function public.pf_h1_legacy_display_valid(jsonb,text);

commit;
