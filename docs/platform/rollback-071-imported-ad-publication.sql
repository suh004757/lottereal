-- 071 rollback disables new imported-ad publication but retains published rows,
-- immutable audit/provenance, stage semantics, staff verification, and close withdrawal.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
drop function if exists public.pf_admin_publish_imported_ad(uuid,jsonb,timestamptz);
-- Deliberately retain the two private tables, field provenance, ad_unconfirmed tier,
-- public sanitized projection, and lifecycle triggers. Existing published rows remain
-- readable and can still be promoted or withdrawn; no new row can be issued.
commit;
