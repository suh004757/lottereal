import {formatListingDisplayPrice, formatManwonAmount} from './utils/propertyPrice.mjs';

const PUBLIC_NEIGHBORHOODS = ['잠실동', '신천동', '송파동'];
const LISTING_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const LISTING_VISIBILITIES = Object.freeze(['롯데부동산', '잠실살이', '거래 완료', '불러오지 못함']);
export const DELETED_LISTINGS = '삭제한 매물';

export function listingVisibility(listing, channelState) {
  if (listing?.admin_deleted_at) return DELETED_LISTINGS;
  if (listing?.closed_at) return '거래 완료';
  if (channelState === 'jamsilsari') return '잠실살이';
  if (channelState === 'lotte') return '롯데부동산';
  return LISTING_VISIBILITIES[3];
}

export function publicationEligibility(listing = {}) {
  if (listing.admin_deleted_at) return {eligible:false,reason:'삭제한 매물은 복구한 뒤 올릴 수 있습니다.'};
  if (listing.closed_at) return {eligible:false,reason:'거래 완료한 매물은 게시할 수 없습니다.'};
  const location = `${listing.address ?? listing.location?.address ?? ''} ${listing.district ?? listing.location?.district ?? ''}`;
  if (!PUBLIC_NEIGHBORHOODS.some(name => location.includes(name))) {
    if (!/[가-힣]+동(?![가-힣])/.test(location)) return {eligible:false,reason:'주소에 동 이름을 적어 주세요.'};
    return {eligible:false,reason:'잠실동·신천동·송파동 매물만 잠실살이에 게시할 수 있습니다.'};
  }
  return {eligible:true,reason:''};
}

export function filterAdminListings(rows, {query='',visibility='',ageDays=0,eligibleOnly=false,now=Date.now()} = {}) {
  const needle = String(query).trim().toLocaleLowerCase('ko-KR');
  const cutoff = Number(ageDays) > 0 ? now - Number(ageDays) * 24 * 60 * 60 * 1000 : null;
  return rows.filter(row => {
    if (Boolean(row.admin_deleted_at) !== (visibility === DELETED_LISTINGS)) return false;
    const verifiedAt = Date.parse(row.last_verified_at || '');
    const isOld = cutoff === null || (!row.closed_at && (!Number.isFinite(verifiedAt) || verifiedAt <= cutoff));
    const searchable = [row.title,row.address,row.complex_name,row.complex,row.district].filter(Boolean).join(' ').toLocaleLowerCase('ko-KR');
    return (!needle || searchable.includes(needle)) &&
      (!visibility || row.visibility === visibility) && isOld && (!eligibleOnly || publicationEligibility(row).eligible);
  });
}

export function formatStoredManwon(value) {
  return formatManwonAmount(value);
}

export function formatAdminListingPrice(listing) {
  return formatListingDisplayPrice(listing, {emptyLabel:true});
}

export function createdListingId(result) {
  const row = Array.isArray(result) ? result[0] : result;
  const id = typeof row?.id === 'string' ? row.id : '';
  return LISTING_ID.test(id) ? id : '';
}

export function priceFieldVisibility(type) {
  return {
    // 전세금은 price에 저장된다. 공개 화면도 전세 금액을 price에서 읽는다.
    price: type !== '월세',
    deposit: type === '월세' || type === '단기임대',
    monthlyRent: type === '월세' || type === '단기임대'
  };
}
