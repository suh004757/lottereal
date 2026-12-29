-- 071 rollback disables new imported-ad publication but retains published rows,
-- immutable audit/provenance, stage semantics, staff verification, and close withdrawal.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
drop function if exists public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz);
drop function if exists public.pf_admin_renew_imported_ad(uuid,text,date,jsonb,timestamptz);
-- Retain all private history, provenance, expiry guards and lifecycle triggers.
-- Existing rows can still be promoted or withdrawn; rollback must not expose expired ads.
commit;
