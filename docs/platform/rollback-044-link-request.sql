-- Disable new links without undoing already-published requests or audits.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function public.pf_admin_link_listing_request(uuid, uuid);
commit;
