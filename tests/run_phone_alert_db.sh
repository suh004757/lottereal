#!/usr/bin/env bash
# Run from the repository root with PostgreSQL binaries on PATH.
set -euo pipefail
pgbin=${PG_TEST_BIN:+${PG_TEST_BIN%/}/}
instance=$(mktemp -d)
trap '"${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$instance"' EXIT
initargs=()
if [[ -n ${PG_TEST_SHARE:-} ]]; then initargs=(-L "$PG_TEST_SHARE"); fi
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 > "$instance/init.log"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" -o "-k $instance -c listen_addresses=''" -w start >/dev/null
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1)
apply=(docs/platform/apply-054-phone-alert.sql)
args=()
for script in docs/platform/apply-04[0-9]-*.sql docs/platform/apply-05[0-3]-*.sql; do args+=(-f "$script"); done
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f docs/platform/apply-m1.sql "${args[@]}" -f "${apply[0]}" -f docs/platform/verify-054-phone-alert.sql \
  -f tests/phone_alert_db_behavior.sql > "$instance/apply.log" 2>&1 || { tail -25 "$instance/apply.log"; exit 1; }
if "${sql[@]}" -f "${apply[0]}" > "$instance/duplicate.log" 2>&1; then exit 1; fi
grep -q '054 already or partially applied' "$instance/duplicate.log"
"${sql[@]}" -q -f docs/platform/rollback-054-phone-alert.sql
"${sql[@]}" -q -f "${apply[0]}" -f docs/platform/verify-054-phone-alert.sql -f tests/phone_alert_db_behavior.sql
"${sql[@]}" -q <<'SQL'
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false),
       set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false) \gset
update public.pf_phone_config set enabled=true;
insert into public.pf_alert_recipients(label,display_name,status) values ('fixture','Fixture','disconnected');
select public.pf_phone_admin_link('fixture')->>'token' as token \gset
select public.pf_phone_register(:'token','https://fcm.googleapis.com/test/parallel','B'||repeat('A',86),repeat('A',22)) \gset
select count(*) from public.pf_phone_claim() \gset
insert into public.inquiries(listing_title,name,phone,email,message,status,metadata)
    values ('synthetic listing','V','01000000000','','synthetic','unread',
      '{"source":"public-inquiry-mvp","inquiry_type":"consultation","source_channel":"website","callback_time":"anytime","privacy_consent":true}');
SQL
query="set role service_role; select coalesce(sum((counts->>'site_inquiry')::integer),0) from public.pf_phone_claim();"
"${sql[@]}" -Atq -c "$query" > "$instance/a" & first=$!
"${sql[@]}" -Atq -c "$query" > "$instance/b" & second=$!
wait "$first"; wait "$second"
diff -u <(printf '0\n1\n') <(sort "$instance/a" "$instance/b")
printf '054 full migration chain, duplicate, rollback/reapply, behavior and concurrent claim: ok\n'
