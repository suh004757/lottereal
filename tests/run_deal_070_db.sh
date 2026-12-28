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
cleanup() {
  "${pgbin}pg_ctl" -D "$instance/data" -m immediate stop >/dev/null 2>&1 || true
  perl -MFile::Path=remove_tree -e 'remove_tree($ARGV[0])' "$instance"
}
trap cleanup EXIT
initargs=()
if [[ -n ${PG_TEST_SHARE:-} ]]; then initargs=(-L "$PG_TEST_SHARE"); fi
"${pgbin}initdb" "${initargs[@]}" -D "$instance/data" -A trust --no-locale -E UTF8 >"$instance/init.log"
"${pgbin}pg_ctl" -D "$instance/data" -l "$instance/server.log" -o "-k $instance -c listen_addresses=''" -w start >/dev/null
sql=("${pgbin}psql" -h "$instance" -d postgres -X -v ON_ERROR_STOP=1)
apply069=docs/platform/apply-069-brokered-home-deals.sql
apply=docs/platform/apply-070-public-past-ads.sql
verify=docs/platform/verify-070-public-past-ads.sql
rollback=docs/platform/rollback-070-public-past-ads.sql
behavior=tests/deal_070_db_behavior.sql
"${sql[@]}" -q -f tests/deal_070_db_bootstrap.sql -f "$apply069" -f "$apply" -f "$verify" -f "$behavior"

"${sql[@]}" -q -f tests/deal_070_db_keep.sql
record="select jsonb_build_object(
  'groups',(select jsonb_agg(to_jsonb(g) order by g.id) from public.pf_deal_groups g),
  'candidates',(select jsonb_agg(to_jsonb(c) order by c.id) from public.pf_deal_candidates c),
  'visibility',(select jsonb_agg(to_jsonb(v) order by v.group_id) from public.pf_past_ad_visibility v))"
"${sql[@]}" -Atq -c "$record" >"$instance/before"
test -s "$instance/before"
"${sql[@]}" -q -f "$rollback"
"${sql[@]}" -Atq <<'SQL' >"$instance/rollback-check"
select to_regprocedure('public.pf_public_past_ads()') is null;
select to_regprocedure('public.pf_admin_past_ads()') is null;
select to_regprocedure('public.pf_admin_set_past_ad_hidden(uuid,boolean,text)') is null;
select has_function_privilege('anon','public.pf_public_brokered_homes()','execute');
select has_function_privilege('authenticated','public.pf_public_brokered_homes()','execute');
select not has_table_privilege('anon','public.pf_past_ad_visibility','select');
SQL
diff -u <(printf 't\nt\nt\nt\nt\nt\n') "$instance/rollback-check"
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
"${sql[@]}" -q -f "$apply" -f "$verify" -f "$behavior"
diff -u "$instance/before" <("${sql[@]}" -Atq -c "$record")
"${sql[@]}" -Atq <<'SQL' >"$instance/reapply-check"
set role anon;
select count(*)=1 from public.pf_public_past_ads() where dong='오륜동' and deal_type='매매';
reset role;
select status='not_ours' from public.pf_deal_groups g join public.pf_deal_candidates c on c.group_id=g.id where c.source_ref='070-keep';
SQL
diff -u <(printf 't\nt\n') "$instance/reapply-check"
printf '070 apply, structure, behavior, rollback preservation and reapply: ok\n'
