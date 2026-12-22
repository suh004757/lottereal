import {formatManwonAmount} from './utils/propertyPrice.mjs';

const PUBLIC_NEIGHBORHOODS = ['잠실동', '신천동', '송파동'];

export function listingVisibility(listing, channelState) {
  if (listing?.closed_at) return '거래 완료';
  if (channelState === 'jamsilsari') return '잠실살이';
  if (channelState === 'lotte') return '롯데부동산';
  return '확인 못 함';
}

export function publicationEligibility(listing = {}) {
  if (listing.closed_at) return {eligible:false,reason:'거래 완료한 매물은 게시할 수 없습니다.'};
  const location = `${listing.address || ''} ${listing.district || ''}`;
  if (!PUBLIC_NEIGHBORHOODS.some(name => location.includes(name))) {
    return {eligible:false,reason:'잠실동·신천동·송파동 매물만 잠실살이에 게시할 수 있습니다.'};
  }
  return {eligible:true,reason:''};
}

export function filterAdminListings(rows, {query='',visibility=''} = {}) {
  const needle = String(query).trim().toLocaleLowerCase('ko-KR');
  return rows.filter(row => (!needle || String(row.title || '').toLocaleLowerCase('ko-KR').includes(needle)) &&
    (!visibility || row.visibility === visibility));
}

export function formatStoredManwon(value) {
  return formatManwonAmount(value);
}

export function priceFieldVisibility(type) {
  return {
    price: type !== '월세',
    deposit: type === '전세' || type === '월세',
    monthlyRent: type === '월세'
  };
}
