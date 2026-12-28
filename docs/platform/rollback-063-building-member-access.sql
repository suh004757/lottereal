-- Restore the 062-compatible Edge Function before removing these RPCs.
begin;
set local lock_timeout = '2s';
drop function if exists public.building_register_title_snapshot(text,text,text,text);
drop function public.building_register_title_cache(text,text,text,text,jsonb);
drop function public.building_register_access(uuid,text,uuid);
drop table public.building_register_continuations;
drop table public.building_register_settings;
commit;
