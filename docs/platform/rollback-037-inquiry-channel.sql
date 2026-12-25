-- Turn off platform inquiry form first. Never delete rows to force rollback.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
LOCK TABLE public.inquiries IN ACCESS EXCLUSIVE MODE;
CREATE TEMP TABLE expected_037 (LIKE public.inquiries) ON COMMIT DROP;
ALTER TABLE pg_temp.expected_037 ADD CONSTRAINT inquiries_valid_payload CHECK (
    status is not null
    and status in ('unread', 'read')
    and phone is not null
    and phone ~ '^[0-9]{9,11}$'
    and listing_title is not null
    and btrim(listing_title) <> ''
    and message is not null
    and btrim(message) <> ''
    and octet_length(message) <= 4000
    and metadata is not null
    and jsonb_typeof(metadata) = 'object'
    and metadata @> '{"privacy_consent": true}'::jsonb
    and metadata->>'source' = 'public-inquiry-mvp'
    and nullif(btrim(metadata->>'inquiry_type'), '') is not null
    and metadata->>'inquiry_type' in ('callback', 'listing', 'consultation')
    and nullif(btrim(metadata->>'source_channel'), '') is not null
    and metadata->>'source_channel' in ('website', 'zigbang', 'dabang', 'naver', 'walkin', 'other', 'platform')
    and nullif(btrim(metadata->>'callback_time'), '') is not null
    and metadata->>'callback_time' in ('anytime', 'today-morning', 'today-afternoon', 'weekday-evening', 'tomorrow')
    and octet_length(coalesce(name, '')) <= 200
    and octet_length(coalesce(email, '')) <= 320
    and octet_length(listing_title) <= 500
    and octet_length(metadata::text) <= 4000
) NOT VALID;
CREATE POLICY inquiries_public_insert
on pg_temp.expected_037
for insert
to anon
with check (
  status = 'unread'
  and phone is not null
  and phone ~ '^[0-9]{9,11}$'
  and listing_title is not null
  and btrim(listing_title) <> ''
  and message is not null
  and btrim(message) <> ''
  and metadata is not null
  and jsonb_typeof(metadata) = 'object'
  and metadata @> '{"privacy_consent": true}'::jsonb
  and metadata ->> 'source' = 'public-inquiry-mvp'
  and metadata ->> 'inquiry_type' in ('callback', 'listing', 'consultation')
  and metadata ->> 'source_channel' in ('website', 'zigbang', 'dabang', 'naver', 'walkin', 'other', 'platform')
  and metadata ->> 'callback_time' in ('anytime', 'today-morning', 'today-afternoon', 'weekday-evening', 'tomorrow')
  and octet_length(coalesce(name, '')) <= 200
  and octet_length(coalesce(email, '')) <= 320
  and octet_length(listing_title) <= 500
  and octet_length(message) <= 4000
  and octet_length(metadata::text) <= 4000
);
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.inquiries'::regclass AND relrowsecurity)
     OR NOT has_table_privilege('anon', 'public.inquiries', 'INSERT')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint a JOIN pg_constraint e ON e.conrelid='pg_temp.expected_037'::regclass AND e.conname='inquiries_valid_payload'
         WHERE a.conrelid='public.inquiries'::regclass AND a.conname=e.conname AND a.contype='c' AND a.convalidated
           AND pg_get_expr(a.conbin,a.conrelid)=pg_get_expr(e.conbin,e.conrelid))
     OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='inquiries'
           AND cmd IN ('ALL','INSERT') AND roles && ARRAY['public','anon']::name[]) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_policy a JOIN pg_policy e ON e.polrelid='pg_temp.expected_037'::regclass AND e.polname='inquiries_public_insert'
         WHERE a.polrelid='public.inquiries'::regclass AND a.polname=e.polname
           AND (a.polcmd,a.polpermissive,a.polroles,pg_get_expr(a.polqual,a.polrelid),pg_get_expr(a.polwithcheck,a.polrelid))
               IS NOT DISTINCT FROM
               (e.polcmd,e.polpermissive,e.polroles,pg_get_expr(e.polqual,e.polrelid),pg_get_expr(e.polwithcheck,e.polrelid))) THEN
    RAISE EXCEPTION '037 baseline differs: no changes made';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inquiries WHERE metadata->>'source_channel'='platform') THEN
    RAISE EXCEPTION '037 rollback blocked: preserve existing platform inquiries';
  END IF;
END;
$guard$;
ALTER TABLE public.inquiries DROP CONSTRAINT inquiries_valid_payload;
DROP POLICY inquiries_public_insert ON public.inquiries;
ALTER TABLE public.inquiries ADD CONSTRAINT inquiries_valid_payload CHECK (
    status is not null
    and status in ('unread', 'read')
    and phone is not null
    and phone ~ '^[0-9]{9,11}$'
    and listing_title is not null
    and btrim(listing_title) <> ''
    and message is not null
    and btrim(message) <> ''
    and octet_length(message) <= 4000
    and metadata is not null
    and jsonb_typeof(metadata) = 'object'
    and metadata @> '{"privacy_consent": true}'::jsonb
    and metadata->>'source' = 'public-inquiry-mvp'
    and nullif(btrim(metadata->>'inquiry_type'), '') is not null
    and metadata->>'inquiry_type' in ('callback', 'listing', 'consultation')
    and nullif(btrim(metadata->>'source_channel'), '') is not null
    and metadata->>'source_channel' in ('website', 'zigbang', 'dabang', 'naver', 'walkin', 'other')
    and nullif(btrim(metadata->>'callback_time'), '') is not null
    and metadata->>'callback_time' in ('anytime', 'today-morning', 'today-afternoon', 'weekday-evening', 'tomorrow')
    and octet_length(coalesce(name, '')) <= 200
    and octet_length(coalesce(email, '')) <= 320
    and octet_length(listing_title) <= 500
    and octet_length(metadata::text) <= 4000
) NOT VALID;
CREATE POLICY inquiries_public_insert
on public.inquiries
for insert
to anon
with check (
  status = 'unread'
  and phone is not null
  and phone ~ '^[0-9]{9,11}$'
  and listing_title is not null
  and btrim(listing_title) <> ''
  and message is not null
  and btrim(message) <> ''
  and metadata is not null
  and jsonb_typeof(metadata) = 'object'
  and metadata @> '{"privacy_consent": true}'::jsonb
  and metadata ->> 'source' = 'public-inquiry-mvp'
  and metadata ->> 'inquiry_type' in ('callback', 'listing', 'consultation')
  and metadata ->> 'source_channel' in ('website', 'zigbang', 'dabang', 'naver', 'walkin', 'other')
  and metadata ->> 'callback_time' in ('anytime', 'today-morning', 'today-afternoon', 'weekday-evening', 'tomorrow')
  and octet_length(coalesce(name, '')) <= 200
  and octet_length(coalesce(email, '')) <= 320
  and octet_length(listing_title) <= 500
  and octet_length(message) <= 4000
  and octet_length(metadata::text) <= 4000
);
ALTER TABLE public.inquiries VALIDATE CONSTRAINT inquiries_valid_payload;
COMMIT;
