-- H6 owner only, with signups OFF. Run the read-only verification first.
-- This is additive: a restrictive policy ANDs with both existing permissive
-- policies (and any other grants). Other buckets and all reads are unchanged.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
LOCK TABLE storage.objects IN ACCESS EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'storage.objects'::regclass AND relrowsecurity)
     OR NOT has_table_privilege('authenticated', 'storage.objects', 'INSERT')
     OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'property-images' AND public)
     OR to_regprocedure('public.is_family_listing_member()') IS NULL
     OR NOT has_function_privilege('authenticated', 'public.is_family_listing_member()', 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='property_images_039_insert_gate')
     OR (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
           AND policyname IN ('Auth upload images','Authenticated users can upload images')
           AND permissive='PERMISSIVE' AND cmd='INSERT' AND qual IS NULL
           AND roles IN (ARRAY['authenticated']::name[], ARRAY['public']::name[])
           AND translate(with_check, E'() \n\t\r', '') IN (
             'bucket_id=''property-images''::text',
             'bucket_id=''property-images''::textANDauth.role=''authenticated''::text',
             'auth.role=''authenticated''::textANDbucket_id=''property-images''::text'
           )) <> 2 THEN
    RAISE EXCEPTION '039 baseline differs: stop, review actual policy definitions and uploader roles';
  END IF;
END;
$guard$;
CREATE POLICY property_images_039_insert_gate ON storage.objects AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (CASE
  WHEN bucket_id IS DISTINCT FROM 'property-images' THEN true
  WHEN current_user = 'authenticated' THEN coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'role' = 'admin') OR public.is_family_listing_member(), false)
  ELSE false
END);
COMMIT;
