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
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql -f docs/platform/apply-p2-m1.sql "${args[@]}" \
  -f docs/platform/apply-084-office-approvals.sql -f docs/platform/verify-084-office-approvals.sql > /dev/null
# The same synthetic offices as verify-p2-m1.sql, up to its posting section.
sed -n '/^begin;/,/^-- 3\. Posting/p' docs/platform/verify-p2-m1.sql > "$instance/setup.sql"
"${sql[@]}" -c "create or replace function auth.uid() returns uuid language sql stable as \$\$ select (auth.jwt()->>'sub')::uuid \$\$; -- the setup uses the invite calls from before 058
  grant execute on function public.claim_office_invite(text), public.admin_issue_office_invite(uuid,text,text) to authenticated"
"${sql[@]}" -At -f "$instance/setup.sql" -f tests/office_approvals_084_db_behavior.sql | grep '^ok'
"${sql[@]}" -f docs/platform/rollback-084-office-approvals.sql -f docs/platform/apply-084-office-approvals.sql -f docs/platform/verify-084-office-approvals.sql
echo "ok - rollback and reapply"
