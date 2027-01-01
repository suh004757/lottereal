#!/usr/bin/env bash
# Disposable socket-only PostgreSQL. Run from the repository root.
set -euo pipefail
pgbin=${PG_TEST_BIN:+${PG_TEST_BIN%/}/}
instance=$(mktemp -d)
trap '"${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$instance"' EXIT
initargs=()
if [[ -n ${PG_TEST_SHARE:-} ]]; then initargs=(-L "$PG_TEST_SHARE"); fi
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 > "$instance/init.log"
# The image's own vault and network extensions, with a throwaway vault key. Nothing leaves the socket.
printf '#!/bin/sh\necho %064d\n' 7 > "$instance/key.sh"; chmod +x "$instance/key.sh"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" \
  -o "-k $instance -c listen_addresses='' -c shared_preload_libraries=supabase_vault,pg_net -c vault.getkey_script=$instance/key.sh" -w start >/dev/null || { cat "$instance/server.log"; exit 1; }
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1 -q)
args=()
for script in docs/platform/apply-043-*.sql; do args+=(-f "$script"); done
"${sql[@]}" -c "create schema if not exists storage; create table if not exists storage.objects(name text, bucket_id text); alter table storage.objects enable row level security;
  create or replace function storage.foldername(name text) returns text[] language sql immutable as 'select (string_to_array(name, ''/''))[1:array_length(string_to_array(name, ''/''),1)-1]'"
"${sql[@]}" -c "create schema if not exists vault; create extension supabase_vault with schema vault"
"${sql[@]}" -f tests/phone_alert_db_bootstrap.sql -f supabase/migrations/028_listing_closed_at.sql \
  -f tests/visit_074_db_hosting.sql -f docs/platform/apply-m1.sql "${args[@]}" > /dev/null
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
"${sql[@]}" -f docs/platform/apply-085-messenger.sql -f docs/platform/apply-089-messenger-alerts.sql -f docs/platform/apply-091-messenger-drafts.sql -f docs/platform/verify-091-messenger-drafts.sql -f tests/messenger_drafts_091_db_behavior.sql
"${sql[@]}" -f docs/platform/rollback-091-messenger-drafts.sql -f docs/platform/apply-091-messenger-drafts.sql -f docs/platform/verify-091-messenger-drafts.sql
echo "ok - rollback and reapply"
