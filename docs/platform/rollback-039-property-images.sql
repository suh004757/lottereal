-- H6 owner only. Keep signup OFF before removing the upload guard.
-- Existing policies, buckets and stored photos remain untouched.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
LOCK TABLE storage.objects IN ACCESS EXCLUSIVE MODE;
CREATE TEMP TABLE expected_039 (LIKE storage.objects) ON COMMIT DROP;
CREATE POLICY expected_gate ON expected_039 AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (CASE
  WHEN bucket_id IS DISTINCT FROM 'property-images' THEN true
  WHEN current_user = 'authenticated' THEN coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin') OR public.is_family_listing_member(), false)
  ELSE false
END);
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy actual JOIN pg_policy expected
    ON expected.polrelid='pg_temp.expected_039'::regclass AND expected.polname='expected_gate'
    WHERE actual.polrelid='storage.objects'::regclass AND actual.polname='property_images_039_insert_gate'
      AND (actual.polcmd, actual.polpermissive, actual.polroles, pg_get_expr(actual.polqual,actual.polrelid),
           pg_get_expr(actual.polwithcheck,actual.polrelid)) IS NOT DISTINCT FROM
          (expected.polcmd, expected.polpermissive, expected.polroles, pg_get_expr(expected.polqual,expected.polrelid),
           pg_get_expr(expected.polwithcheck,expected.polrelid))) THEN
    RAISE EXCEPTION '039 gate missing or changed: stop without rollback';
  END IF;
END;
$guard$;
DROP POLICY property_images_039_insert_gate ON storage.objects;
COMMIT;
