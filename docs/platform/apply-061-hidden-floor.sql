-- 061: an office may keep the real floor in its private mandate record when buyers see only a band.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

CREATE OR REPLACE FUNCTION public.pf_valid_mandate(m jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select coalesce(jsonb_typeof(m) = 'object'
    and (m - array['client_role','requested_on','scope','co_broker_office','floor_actual']) = '{}'::jsonb
    and m->>'client_role' in ('소유자','임차인','공동중개사무소')
    and public.pf_valid_past_date(m->'requested_on')
    and public.pf_valid_text(m->'scope', 300)
    and ((m->>'client_role' = '공동중개사무소') = public.pf_valid_text(m->'co_broker_office', 80))
    and (m->>'client_role' = '공동중개사무소' or not m ? 'co_broker_office')
    and (not m ? 'floor_actual' or (jsonb_typeof(m->'floor_actual') = 'number' and m->>'floor_actual' ~ '^-?[1-9][0-9]{0,2}$')), false);
$function$;
commit;
