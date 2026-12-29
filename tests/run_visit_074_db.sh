#!/usr/bin/env bash
# Disposable socket-only PostgreSQL. Run from the repository root.
set -euo pipefail
pgbin=${PG_TEST_BIN:+${PG_TEST_BIN%/}/}
instance=$(mktemp -d)
trap '"${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$instance"' EXIT
initargs=()
if [[ -n ${PG_TEST_SHARE:-} ]]; then initargs=(-L "$PG_TEST_SHARE"); fi
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 > "$instance/init.log"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" -o "-k $instance -c listen_addresses=''" -w start >/dev/null
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1 -q)
args=()
for script in docs/platform/apply-0[4-6][0-9]-*.sql docs/platform/apply-07[0-4]-*.sql; do args+=(-f "$script"); done
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql -f docs/platform/apply-p2-m1.sql "${args[@]}" \
  -f docs/platform/verify-074-visit-request.sql -f tests/visit_074_db_behavior.sql -f tests/visit_074_db_retention.sql \
  -f docs/platform/rollback-074-visit-request.sql \
  -c "do \$\$ begin assert not public.pf_visit_enabled(); assert to_regprocedure('public.pf_visit_status_read(text)') is null; assert has_function_privilege('service_role','public.pf_visit_forget(boolean)','EXECUTE'); assert (select count(*) from public.pf_visit_requests)=1; end \$\$" \
  -f docs/platform/apply-074-visit-request.sql -f docs/platform/verify-074-visit-request.sql \
  -c "do \$\$ begin assert (select count(*) from public.pf_visit_requests)=1; assert (select count(*) from public.pf_visit_audit)=7; end \$\$"
printf 'ok - rollback and reapply preserve requests and audit\n'
