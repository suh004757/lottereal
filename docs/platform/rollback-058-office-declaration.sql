-- 058 rollback. Recorded confirmations are kept in the columns.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function public.claim_office_invite(text, text);
drop function public.admin_issue_office_invite(uuid, text, text, text);
grant execute on function public.claim_office_invite(text), public.admin_issue_office_invite(uuid, text, text) to authenticated;
commit;
