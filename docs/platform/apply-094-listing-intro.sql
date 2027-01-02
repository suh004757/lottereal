-- Apply after 093. A short written introduction for the public listing page.
-- It is kept apart from description, which ad sync rewrites from the facts.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
alter table public.property_listings add column intro text
  constraint property_listings_intro_length check (char_length(intro) between 1 and 600);
grant select(intro) on public.property_listings to anon, authenticated;
notify pgrst,'reload schema';
commit;
