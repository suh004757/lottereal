-- Disable 073 without erasing receipts, historical refs, drafts or accepted listing values.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function if exists public.pf_ad_sync_apply(jsonb,text[],boolean);
drop function if exists public.pf_ad_sync_snapshot(text,jsonb);
drop function if exists public.pf_ad_sync_one(text,jsonb,text,timestamptz,boolean);
drop function if exists public.pf_ad_sync_071_description(jsonb);
drop function if exists public.pf_ad_sync_h1_move_in(text);
drop function if exists public.pf_ad_sync_ref_valid(text);
drop function if exists public.pf_ad_sync_version();
drop view if exists public.pf_ad_sync_refs;
notify pgrst,'reload schema';
commit;
