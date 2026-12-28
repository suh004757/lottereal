#!/usr/bin/env bash
# Run from the repository root with PostgreSQL binaries on PATH (or PG_TEST_BIN set).
set -euo pipefail
pgbin=${PG_TEST_BIN:+${PG_TEST_BIN%/}/}
for command in initdb pg_ctl psql; do
  [[ -x ${pgbin}${command} ]] || command -v "${pgbin}${command}" >/dev/null || {
    printf 'missing PostgreSQL test binary: %s\n' "${pgbin}${command}" >&2
    exit 69
  }
done
instance=$(mktemp -d)
trap '"${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$instance"' EXIT
initargs=()
if [[ -n ${PG_TEST_SHARE:-} ]]; then initargs=(-L "$PG_TEST_SHARE"); fi
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 >"$instance/init.log"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" -o "-k $instance -c listen_addresses=''" -w start >/dev/null
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1)
apply=docs/platform/apply-069-brokered-home-deals.sql
rollback=docs/platform/rollback-069-brokered-home-deals.sql
verify=docs/platform/verify-069-brokered-home-deals.sql
behavior=tests/deal_069_db_behavior.sql
"${sql[@]}" -q -f tests/deal_069_db_bootstrap.sql -f "$apply" -f "$verify" -f "$behavior"

# Seed one durable synthetic row, then prove rollback removes RPCs but not records.
"${sql[@]}" -q <<'SQL'
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000069',false),
       set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false) \gset
set role authenticated;
select public.pf_admin_import_deal_candidates('[{"source":"lifecycle","source_ref":"keep-1","deal_type":"매매","price_text":"합성 1억","dong":"잠실동","lot":"69","advertised_on":"2026-01-01"}]');
reset role;
SQL
"${sql[@]}" -q -f "$rollback"
"${sql[@]}" -Atq <<'SQL' >"$instance/rollback-check"
select count(*) from public.pf_deal_candidates where source='lifecycle' and source_ref='keep-1';
select to_regprocedure('public.pf_admin_deal_groups()') is null;
select to_regprocedure('public.pf_public_brokered_homes()') is null;
select not has_table_privilege('anon','public.pf_deal_candidates','select');
SQL
diff -u <(printf '1\nt\nt\nt\n') "$instance/rollback-check"
"${sql[@]}" -q -f "$apply" -f "$verify" -f "$behavior"
"${sql[@]}" -Atq -c "select count(*) from public.pf_deal_candidates where source='lifecycle' and source_ref='keep-1'" >"$instance/reapply-check"
diff -u <(printf '1\n') "$instance/reapply-check"
printf '069 apply, structure, behavior, rollback preservation and reapply: ok\n'
