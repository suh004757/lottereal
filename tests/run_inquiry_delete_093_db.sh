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
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql > /dev/null
"${sql[@]}" <<'SQL'
do $$ begin
  if to_regclass('public.inquiries') is null then
    create table public.inquiries(id uuid primary key, listing_id uuid, listing_title text, name text, phone text, email text, message text, status text, metadata jsonb, created_at timestamptz);
  end if;
  alter table public.inquiries add column if not exists listing_id uuid;
  if to_regclass('public.inquiry_status_audit') is null then
    create table public.inquiry_status_audit(inquiry_id uuid, actor_id uuid, previous_status text, new_status text);
  end if;
  if to_regclass('public.property_listings') is null then create table public.property_listings(id uuid primary key, title text); end if;
end $$;
SQL
"${sql[@]}" -f docs/platform/apply-093-inquiry-delete.sql -f docs/platform/verify-093-inquiry-delete.sql -f tests/inquiry_delete_093_db_behavior.sql
"${sql[@]}" -f docs/platform/rollback-093-inquiry-delete.sql -f docs/platform/apply-093-inquiry-delete.sql -f docs/platform/verify-093-inquiry-delete.sql
echo "ok - rollback and reapply"
