-- Disable 074 without deleting any visit requests or history. Reapply 074 to restore access (still off).
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
update public.pf_visit_config set enabled=false where singleton;
-- Keep the widened watch constraint, since the shared cursor may still reference old events.
drop trigger if exists pf_visit_watch on public.pf_visit_requests;
drop function if exists public.pf_submit_visit_with_status(uuid,date[],text[],text,text);
drop function if exists public.pf_visit_status_change(text,integer,text,date[],text[]);
drop function if exists public.pf_visit_status_read(text);
drop function if exists public.pf_admin_list_visits(integer);
drop function if exists public.pf_admin_visit_today();
drop function if exists public.pf_admin_update_visit(uuid,integer,date,text,text);
-- Keep the service-only forget RPC: retained requests still need privacy cleanup.
notify pgrst,'reload schema';
commit;
