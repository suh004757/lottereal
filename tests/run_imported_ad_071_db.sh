#!/usr/bin/env bash
set -euo pipefail
pgbin=${PG_TEST_BIN:+${PG_TEST_BIN%/}/}
for command in initdb pg_ctl psql; do
  [[ -x ${pgbin}${command} ]] || command -v "${pgbin}${command}" >/dev/null || {
    printf 'missing PostgreSQL test binary: %s\n' "${pgbin}${command}" >&2; exit 69; }
done
instance=$(mktemp -d "${TMPDIR:-/tmp}/071-pg.XXXXXX")
trap '"${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$instance"' EXIT
initargs=(); [[ -n ${PG_TEST_SHARE:-} ]] && initargs=(-L "$PG_TEST_SHARE")
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 >"$instance/init.log"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" -o "-k $instance -c listen_addresses=''" -w start >/dev/null
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1)
apply=docs/platform/apply-071-imported-ad-publication.sql
verify=docs/platform/verify-071-imported-ad-publication.sql
rollback=docs/platform/rollback-071-imported-ad-publication.sql
"${sql[@]}" -q -f tests/imported_ad_071_db_bootstrap.sql -f docs/platform/apply-052-owner-check.sql -c 'update public.pf_owner_check_config set enabled=true' -f "$apply" -f "$verify" -f tests/imported_ad_071_db_behavior.sql
"${sql[@]}" -q -f tests/imported_ad_071_db_keep.sql
record="select jsonb_build_object('publication',(select to_jsonb(p) from public.pf_imported_ad_publications p where imported_listing_id='30000000-0000-4000-8000-000000000071'),'listing',(select to_jsonb(l) from public.property_listings l join public.pf_imported_ad_publications p on p.listing_id=l.id where p.imported_listing_id='30000000-0000-4000-8000-000000000071'),'verification',(select to_jsonb(v) from public.pf_listing_verifications v join public.pf_imported_ad_publications p on p.verification_id=v.id where p.imported_listing_id='30000000-0000-4000-8000-000000000071'))"
"${sql[@]}" -Atq -c "$record" >"$instance/before"
"${sql[@]}" -q -f "$rollback"
test "$("${sql[@]}" -Atq -c "select to_regprocedure('public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)') is null")" = t
listing_id=$("${sql[@]}" -Atq -c "select listing_id from public.pf_imported_ad_publications where imported_listing_id='30000000-0000-4000-8000-000000000071'")
test "$("${sql[@]}" -Atq -c "set role anon; select count(*) from public.pf_public_listing_verifications_h1 where listing_id='$listing_id'")" = 1
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
"${sql[@]}" -q -f "$apply" -f "$verify" -f tests/imported_ad_071_db_behavior.sql
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
printf '071 apply, verify, behavior, rollback preservation and reapply: ok\n'
