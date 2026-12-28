-- 069 rollback removes every RPC but deliberately retains private candidate and review records.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function if exists public.pf_public_brokered_homes();
drop function if exists public.pf_admin_split_deal(uuid,uuid);
drop function if exists public.pf_admin_link_deal(uuid,uuid,uuid[],timestamptz);
drop function if exists public.pf_admin_undo_deal(uuid,timestamptz,uuid[]);
drop function if exists public.pf_admin_judge_deal(uuid,text,date,text,text,uuid[],boolean);
drop function if exists public.pf_admin_deal_groups();
drop function if exists public.pf_admin_import_deal_candidates(jsonb);
-- pf_deal_key_part and both private tables are retained because table constraints and
-- normalized historical records depend on them. They remain FORCE RLS with no grants.
commit;
