import { normalizeActivitySummary, normalizePublicReceipts, renderPublicReceipts } from './externalInquiryReceipts.mjs';
import { listPublicExternalInquiryReceipts } from './services/inquiryReceiptAdapter.js';
import { getSupabaseClient } from './config/supabaseConfig.js';
import { findFormerListingNumbers, findPublicListingNumbers } from './utils/listingNumber.mjs';
import { resolveLotteRealPublicPresentation,jamsilsariDetailUrl } from './services/listingSeparation.mjs';
import { getListingDetailUrl } from './utils/listingRoutes.mjs';

const section = document.querySelector('[data-external-inquiry-receipts]');

if (section) {
  const list = section.querySelector('[data-receipt-list]');
  loadReceipts();

  async function loadReceipts() {
    if (!list) return;
    list.innerHTML = '<p class="lr-receipt-empty">관심 현황을 불러오는 중입니다.</p>';
    try {
      const activity = await listPublicExternalInquiryReceipts();
      const receipts = normalizePublicReceipts(activity.items);
      const summary = normalizeActivitySummary(activity.summary);
      const client = getSupabaseClient();
      const numbers = receipts.map(row => row.listingNumber);
      const current = await findPublicListingNumbers(client,numbers);
      const found = new Set(current.map(row => row.listing_number));
      const live = [...current,...await findFormerListingNumbers(client,numbers.filter(number => !found.has(number)))];
      const links = new Map(await Promise.all(live.filter(row => row.is_imported).map(async row => {
        const {channel} = await resolveLotteRealPublicPresentation(client,row.listing_id);
        return [row.listing_number,channel === 'jamsilsari' ? jamsilsariDetailUrl(row.listing_id) : getListingDetailUrl({id:row.listing_id})];
      })));
      list.innerHTML = renderPublicReceipts(receipts,summary,links);
    } catch (_error) {
      list.innerHTML = '<div class="lr-receipt-empty"><strong>관심 현황을 잠시 불러오지 못했습니다.</strong><span>궁금한 매물은 전화나 문의로 바로 확인해드릴게요.</span><a href="jamsilsari/inquiry.html">매물 문의하기</a></div>';
    }
  }
}
