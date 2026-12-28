-- 057 rollback removes feedback and its notification cursor. Back up only if authorized.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function if exists public.pf_phone_claim_feedback();
alter table public.pf_phone_devices drop column if exists feedback_cursor_at;
drop function if exists public.pf_feedback_watch_count(timestamptz);
drop function if exists public.pf_admin_set_feedback_status(uuid,text);
drop function if exists public.pf_admin_list_feedback(int,int,uuid);
drop function if exists public.pf_admin_feedback_unread_count();
drop function if exists public.pf_submit_feedback(text,text,text);
drop table if exists public.pf_feedback;
drop function if exists public.pf_feedback_has_phone(text);
drop function if exists public.pf_feedback_clean(text);
commit;
