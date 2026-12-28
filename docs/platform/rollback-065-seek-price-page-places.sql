begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- Keep existing names and names used by saved requests.
do $$ begin
  if to_regclass('public.pf_seek_places_added_065') is null then return; end if;
  lock table public.pf_seek_requests in share row exclusive mode;
  delete from public.pf_seek_places p using public.pf_seek_places_added_065 a
   where p.name = a.name
     and not exists (select from public.pf_seek_requests r where p.name = any(r.places));
end $$;
commit;
