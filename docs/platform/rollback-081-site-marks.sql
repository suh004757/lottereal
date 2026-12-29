-- Removes only the administrator's clear function; 080 and its totals remain.
begin;
drop function if exists public.pf_admin_site_marks(boolean);
notify pgrst,'reload schema';
commit;
