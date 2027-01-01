import {getListingFreshness} from '../../js/utils/listingFreshness.mjs';
export const SHOW_COMPLETED = false;
// A fresh ad says what it is; the recheck label is for ads past the review age or gone from the portal.
const AD_CURRENT = ['광고 중', '우리 사무소가 지금 광고하고 있는 매물이에요. 보러 가시기 전에 중개사가 가격과 입주일을 확인해 드려요.'];
export const TIERS = Object.freeze({
  site_visit: ['중개사무소 방문 확인', '중개사무소가 현장에서 매물과 거주 상태를 직접 확인했습니다.'],
  owner_listed: ['소유자 직접 의뢰', '소유자 또는 가족이 방문·전화로 중개를 의뢰했습니다. 중개사무소가 아직 방문하지 않았습니다.'],
  tenant_listed: ['거주 임차인 의뢰', '현재 거주 임차인이 방문·전화로 중개를 의뢰했습니다. 중개사무소가 아직 방문하지 않았습니다.'],
  ad_unconfirmed: ['중개사 재확인 필요', '우리 사무소가 광고한 매물이에요. 시간이 지나면 가격이나 입주일이 바뀌거나 거래가 끝났을 수 있어서, 보러 가시기 전에 중개사가 한 번 더 확인해 드려요.'],
});
const day = 86400000;
export function listingStatus(row, {now = new Date(), showCompleted = SHOW_COMPLETED} = {}) {
  if (!row || !Object.hasOwn(TIERS, row.tier) || !row.verified_at || !Number.isFinite(Date.parse(row.verified_at))) return null;
  if (row.closed_at != null) {
    const ageMs = +now - Date.parse(row.closed_at);
    return showCompleted && ageMs >= 0 && Math.floor(ageMs / day) <= 60 ? {label:'거래완료', completed:true} : null;
  }
  const {needsReview:aged, ageDays, verifiedAt} = getListingFreshness({last_verified_at:row.verified_at}, {now, reviewAfterDays:31});
  const adUnconfirmed = row.tier === 'ad_unconfirmed';
  const needsReview = aged || (adUnconfirmed && row.publication_stage === 'ad_missing');
  const [tierLabel, explanation] = adUnconfirmed && !needsReview ? AD_CURRENT : TIERS[row.tier];
  const scope = row.listing_scope;
  return {tier:row.tier, tierLabel, explanation, ageDays, verifiedAt, needsReview,
    confirmed:!adUnconfirmed, dateLabel:adUnconfirmed ? '올린 날' : '마지막 확인',
    label:adUnconfirmed ? tierLabel : needsReview ? '재확인 필요' : '확인됨',
    scopeLabel:scope === 'shared' ? '중복 게재' : scope === 'exclusive' ? '잠실살이 단독' : '',
    notice:scope === 'shared' ? '다른 채널에도 게재된 매물입니다. 방문 전 거래 가능 여부를 확인해 주세요.' :
      !adUnconfirmed && (scope !== 'exclusive' || needsReview) ? '방문 전 가격과 입주일, 거래 가능 여부를 확인해 주세요.' : ''};
}
