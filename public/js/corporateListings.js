import { getClient } from '../jamsilsari/js/client.mjs';
import { formatListingDisplayPrice, isPriceOnRequest } from './utils/propertyPrice.mjs';
import { getListingDetailUrl, isCorporateListing } from './utils/listingRoutes.mjs';
import { getListingFreshness, getListingFreshnessCopy } from './utils/listingFreshness.mjs';

const card = document.querySelector('[data-yongsan-listing]');

async function showPublishedYongsan() {
  // The anonymous public listing policy excludes closed/deleted rows. Do not
  // use a signed-in admin client or expose a static price if this read fails.
  const { data, error } = await getClient().from('property_listings')
    .select('id,title,district,property_type,price,deposit,monthly_rent,last_verified_at,created_at')
    .or('district.ilike.%용산%,title.ilike.%용산%');
  if (error) return;
  const matches = (data ?? []).filter(row => isCorporateListing(row)
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.id ?? ''));
  if (matches.length !== 1) return;
  const listing = matches[0];
  const price = formatListingDisplayPrice(listing);
  const freshness = getListingFreshnessCopy(getListingFreshness(listing), 'ko');
  card.querySelector('h3').textContent = listing.title || '용산 사옥';
  card.querySelector('[data-yongsan-price]').textContent = freshness && price && !isPriceOnRequest(listing) ? `${freshness.pricePrefix} ${price}` : price;
  card.querySelector('[data-yongsan-status]').textContent = freshness?.message ?? '';
  card.querySelector('a').href = getListingDetailUrl(listing);
  card.hidden = false;
}

if (card) void showPublishedYongsan().catch(() => {});
