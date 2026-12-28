-- 062 rollback: drops the private cache and counters.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
drop function public.building_register_take_quota(uuid,text);
drop table public.building_register_global_usage, public.building_register_user_usage, public.building_register_cache;
commit;
