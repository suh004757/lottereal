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

# Save a judgment and compare its full record across rollback and reapply.
"${sql[@]}" -q -f tests/deal_069_db_keep.sql
record="select jsonb_build_object(
  'groups',(select jsonb_agg(to_jsonb(g) order by g.id) from public.pf_deal_groups g),
  'candidates',(select jsonb_agg(to_jsonb(c) order by c.id) from public.pf_deal_candidates c))"
"${sql[@]}" -Atq -c "$record" >"$instance/before"
test -s "$instance/before"
"${sql[@]}" -q -f "$rollback"
"${sql[@]}" -Atq <<'SQL' >"$instance/rollback-check"
select to_regprocedure('public.pf_admin_deal_groups()') is null;
select to_regprocedure('public.pf_admin_judge_deal(uuid,text,date,text,text,uuid[],boolean)') is null;
select to_regprocedure('public.pf_admin_link_deal(uuid,uuid,uuid[],timestamptz)') is null;
select to_regprocedure('public.pf_public_brokered_homes()') is null;
select not has_table_privilege('anon','public.pf_deal_candidates','select');
SQL
diff -u <(printf 't\nt\nt\nt\nt\n') "$instance/rollback-check"
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
"${sql[@]}" -q -f "$apply" -f "$verify" -f "$behavior"
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
printf '069 apply, structure, behavior, rollback preservation and reapply: ok\n'
