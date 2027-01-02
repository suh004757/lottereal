-- Public pages must stop selecting intro before this runs. Written introductions are lost, so copy them first.
begin;
set local lock_timeout='2s';
alter table public.property_listings drop column intro;
notify pgrst,'reload schema';
commit;
