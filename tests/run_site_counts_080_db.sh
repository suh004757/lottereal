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
for script in docs/platform/apply-0[4-6][0-9]-*.sql docs/platform/apply-07[0-5]-*.sql; do args+=(-f "$script"); done
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql -f docs/platform/apply-p2-m1.sql "${args[@]}" \
  -f docs/platform/apply-079-seek-source-count.sql -f docs/platform/apply-080-site-counts.sql \
  -f docs/platform/verify-080-site-counts.sql -f tests/site_counts_080_db_behavior.sql
# Independent sessions race for the same slot.
pids=()
for i in {1..8}; do
  "${sql[@]}" -o /dev/null -c "set role anon; set request.headers='{\"cf-connecting-ip\":\"192.0.2.80\",\"user-agent\":\"Synthetic concurrency\"}'; select public.pf_count_event('visit',null,'other');" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
"${sql[@]}" -c "do \$\$ begin assert (select hits from public.pf_site_daily where event='visit' and source='other')=1; assert (select count(*) from public.pf_site_seen)=1; end \$\$;"
printf '%s\n' 'ok - concurrent calls counted once'
