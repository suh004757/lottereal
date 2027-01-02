begin;
drop view if exists public.pf_public_listing_old_numbers;
notify pgrst, 'reload schema';
commit;
