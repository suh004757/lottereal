-- DRAFT ONLY: synthetic review target for eliminating the create-before-publish gap.
-- Do not apply to production from this branch. Existing rows are not copied or moved.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $$ begin
  if to_regclass('public.property_listings') is null then
    raise exception 'property_listings prerequisite missing';
  end if;
  if to_regclass('public.lottereal_public_listings') is not null then
    raise exception 'lottereal_public_listings already exists; reconcile manually';
  end if;
end $$;

alter table public.property_listings
  add column publication_channel text not null default 'lotte'
  check (publication_channel in ('lotte','jamsilsari'));

-- Existing rows keep their current Lotte behavior through the metadata-only default.
-- A future admin publish transaction would set jamsilsari before the row can be read
-- through this view, removing the browser-only timing window.
create view public.lottereal_public_listings
with (security_barrier = true, security_invoker = true) as
select id, title, description, price, deposit, monthly_rent, currency,
       property_type, address, city, district, latitude, longitude,
       images, created_at, last_verified_at
from public.property_listings
where publication_channel = 'lotte';

revoke all on public.lottereal_public_listings from public, anon, authenticated;
grant select on public.lottereal_public_listings to anon, authenticated;

-- This draft intentionally does not grant a browser write to publication_channel.
-- The production follow-up must expose one reviewed admin RPC that inserts the listing
-- and its channel atomically, then switch Lotte list/detail reads to this view.
commit;
