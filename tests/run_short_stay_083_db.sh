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
for script in docs/platform/apply-0[4-6][0-9]-*.sql docs/platform/apply-07[0-8]-*.sql; do args+=(-f "$script"); done
apply=docs/platform/apply-083-short-stay-display.sql
verify=docs/platform/verify-083-short-stay-display.sql
rollback=docs/platform/rollback-083-short-stay-display.sql
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql -f docs/platform/apply-h1-fields.sql -f docs/platform/apply-p2-m1.sql "${args[@]}" \
  -f docs/platform/apply-082-office-join-number.sql -f "$apply" -f "$apply" -f "$verify" -f "$rollback" -f "$rollback" \
  -f "$apply" -f tests/short_stay_083_db_behavior.sql
if "${sql[@]}" -f "$rollback" > "$instance/refusal.log" 2>&1; then
  printf 'Rollback unexpectedly accepted a short stay\n' >&2; exit 1
fi
grep -F '083 rollback refused: short-stay verification or visit exists' "$instance/refusal.log"
"${sql[@]}" -f "$verify"
printf '083 apply, repeat, verify, clean rollback, public view and guarded rollback: OK\n'
