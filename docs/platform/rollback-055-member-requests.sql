-- 055 rollback removes only which account kept which link; requests and links stay.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function public.member_forget_request(uuid);
drop function public.member_my_requests();
drop function public.member_save_request(text);
drop function public.pf_member_request_payload(uuid);
drop table public.pf_member_requests;
commit;
