-- H6 preflight and after-check; read-only, output only summarized counts.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
SELECT count(*) FILTER (WHERE convalidated) AS validated_payload_checks,
       count(*) FILTER (WHERE convalidated AND pg_get_expr(conbin,conrelid) LIKE '%''platform''%') AS platform_payload_checks
FROM pg_constraint WHERE conrelid='public.inquiries'::regclass AND contype='c' AND conname='inquiries_valid_payload';
SELECT count(*) AS public_insert_policies,
       count(*) FILTER (WHERE with_check LIKE '%''platform''%') AS platform_insert_policies
FROM pg_policies WHERE schemaname='public' AND tablename='inquiries'
  AND policyname='inquiries_public_insert' AND cmd='INSERT' AND permissive='PERMISSIVE' AND roles=ARRAY['anon']::name[];
SELECT count(*) AS inquiries_preserved,
       count(*) FILTER (WHERE metadata->>'source_channel'='platform') AS platform_inquiries
FROM public.inquiries;
COMMIT;
-- Expected 1 validated CHECK and 1 policy; platform count in each definition
-- changes from 0 to 1 on apply. Row counts do not change on apply or rollback.
