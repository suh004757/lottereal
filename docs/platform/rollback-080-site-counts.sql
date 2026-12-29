-- Removes only 080; its aggregate counts will be lost. 079 and applications remain.
begin;
drop function if exists public.pf_admin_site_counts(integer);
drop function if exists public.pf_count_event(text,text,text);
drop table if exists public.pf_site_seen;
drop table if exists public.pf_site_day_secret;
drop table if exists public.pf_site_daily;
notify pgrst,'reload schema';
commit;
