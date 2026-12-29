#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

# Use only a disposable database already migrated through 070. The login must be
# able to run the DDL and SET ROLE anon/authenticated. Leave credentials out of logs.
# Usage: PG_TEST_DATABASE_URL=<disposable DB connection> bash tests/run_imported_ad_071_db.sh
# --local-sql emits the same suite without the 070 prerequisite check for embedded tests.
if [[ $# -gt 1 || ($# -eq 1 && $1 != --local-sql) ]]; then
  printf 'Use PG_TEST_DATABASE_URL or --local-sql\n' >&2; exit 64
fi

emit_suite() {
  local apply=docs/platform/apply-071-imported-ad-publication.sql
  local verify=docs/platform/verify-071-imported-ad-publication.sql
  local rollback=docs/platform/rollback-071-imported-ad-publication.sql
  local behavior=tests/imported_ad_071_db_behavior.sql
  # Reuse the exact statements inside a single outer transaction so neither the
  # schema nor synthetic rows survive, even if a check fails.
  body() { awk '$0 !~ /^(begin|commit|rollback);$/' "$@"; }
  run_behavior() {
    printf 'savepoint run_behavior;\n'
    body "$behavior"
    printf 'rollback to savepoint run_behavior; release savepoint run_behavior;\n'
  }
  printf 'begin;\n'
  if [[ ${1:-} != --local-sql ]]; then
    printf '%s\n' "do \$\$ begin if to_regprocedure('public.pf_public_past_ads()') is null then raise exception 'Use a disposable database migrated through 070'; end if; end \$\$;"
  fi
  printf 'update public.pf_owner_check_config set enabled=true;\n'
  body "$apply" "$verify"
  run_behavior
  body tests/imported_ad_071_db_keep.sql
  body "$rollback"
  printf '%s\n' "do \$\$ begin assert to_regprocedure('public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz)') is null; assert to_regprocedure('public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz)') is null; end \$\$;"
  body tests/imported_ad_071_db_preserved.sql "$apply" "$verify" tests/imported_ad_071_db_preserved.sql
  run_behavior
  printf "rollback;\nselect '071 apply, verify, behavior, rollback preservation and reapply: ok' as result;\n"
}

if [[ ${1:-} == --local-sql ]]; then
  emit_suite "$1"
else
  : "${PG_TEST_DATABASE_URL:?Set PG_TEST_DATABASE_URL to a disposable database migrated through 070}"
  emit_suite | PGDATABASE=$PG_TEST_DATABASE_URL "${PG_TEST_BIN:+${PG_TEST_BIN%/}/}psql" -X -v ON_ERROR_STOP=1 -q -f -
fi
