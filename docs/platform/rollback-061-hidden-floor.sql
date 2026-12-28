-- 061 rollback. Records that already hold a floor stay readable; saving them again needs 061.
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
    and (m - array['client_role','requested_on','scope','co_broker_office']) = '{}'::jsonb
    and m->>'client_role' in ('소유자','임차인','공동중개사무소')
    and public.pf_valid_past_date(m->'requested_on')
    and public.pf_valid_text(m->'scope', 300)
    and ((m->>'client_role' = '공동중개사무소') = public.pf_valid_text(m->'co_broker_office', 80))
    and (m->>'client_role' = '공동중개사무소' or not m ? 'co_broker_office'), false);
$function$;
commit;
