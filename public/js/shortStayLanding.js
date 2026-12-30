import { browseRepository, loadDetail } from '../jamsilsari/js/platformListings.mjs';
import { SHORTSTAY_LISTING_ID } from './utils/leaseQuote.mjs';
import { jamsilsariDetailUrl } from './services/listingSeparation.mjs';

async function findPublishedListing() {
  try {
    const { getClient } = await import('../jamsilsari/js/client.mjs');
    return await loadDetail(browseRepository(getClient()), SHORTSTAY_LISTING_ID);
  } catch {
    return null;
  }
}

// Leave the contact link usable while checking. If the check fails, the old
// calendar and application form keep their existing availability behavior.
const deadline = new Promise(resolve => setTimeout(resolve, 3500, null));
const published = await Promise.race([findPublishedListing(), deadline]);
if (published && !published.status.completed) {
  document.querySelectorAll('[data-shortstay-platform]').forEach(link => {
    link.href = jamsilsariDetailUrl(SHORTSTAY_LISTING_ID);
    link.textContent = link.matches('.lr-btn--primary, [data-lease-request-link]')
      ? '잠실살이에서 매물 보기' : '잠실살이에서 문의하기';
    link.hidden = false;
  });
  const hero = document.querySelector('.shortstay-hero-cta');
  hero.querySelector('span').hidden = true;
  hero.hidden = false;
} else {
  await import('./leaseRequest.js');
}
