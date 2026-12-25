-- Safe BEFORE or AFTER 039. Counts only; no names, paths, or account identifiers.
-- Before applying, cross-check every current uploader (including batch workflows)
-- against the allowed roles. Historic object ownership alone is not that roster.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
SELECT count(*) FILTER (WHERE admin) AS administrators,
       count(*) FILTER (WHERE NOT admin AND family) AS non_admin_family,
       count(*) FILTER (WHERE NOT admin AND NOT family) AS other_accounts
FROM (
  SELECT coalesce(u.raw_app_meta_data ->> 'role' = 'admin', false) AS admin,
         EXISTS (SELECT 1 FROM public.family_listing_members m WHERE m.user_id = u.id) AS family
  FROM auth.users u
) AS populations;
SELECT count(*) AS existing_objects,
       count(*) FILTER (WHERE u.id IS NULL) AS objects_without_current_account,
       count(*) FILTER (WHERE u.id IS NOT NULL
         AND u.raw_app_meta_data ->> 'role' IS DISTINCT FROM 'admin'
         AND m.user_id IS NULL) AS objects_owned_by_other_accounts
FROM storage.objects o
LEFT JOIN auth.users u ON u.id::text = o.owner_id
LEFT JOIN public.family_listing_members m ON m.user_id = u.id
WHERE o.bucket_id = 'property-images';
SELECT count(*) FILTER (WHERE policyname IN ('Auth upload images','Authenticated users can upload images')
         AND cmd = 'INSERT' AND permissive = 'PERMISSIVE') AS legacy_upload_rules,
       count(*) FILTER (WHERE policyname = 'property_images_039_insert_gate'
         AND cmd = 'INSERT' AND permissive = 'RESTRICTIVE' AND roles = ARRAY['public']::name[]
         AND with_check LIKE '%is_family_listing_member()%') AS upload_gate_rules,
       count(*) FILTER (WHERE cmd IN ('SELECT','ALL')) AS storage_read_rules
FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
COMMIT;
-- Expected gate count: 0 before / 1 after; legacy count 2 in both cases.
-- After H6 deployment, authenticate approved admin/family and ordinary test
-- accounts separately; check INSERT success/success/denied and public image read.
