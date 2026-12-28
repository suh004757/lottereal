import {formatManwonAmount} from '../../js/utils/propertyPrice.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const LABELS = {
  seek:{new:'접수했어요',contacted:'살펴보고 있어요',searching:'매물을 찾고 있어요',done:'마쳤어요'},
  owner:{new:'접수했어요',reviewing:'살펴보고 있어요',published:'매물을 올렸어요',rejected:'전화로 안내해 드려요'},
};
export const TYPES = {sale:'매매',jeonse:'전세',monthly:'월세',monthly_rent:'월세',short_term:'단기임대','short-term':'단기임대'};

export function validStatus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['seek','owner'].includes(value.kind)) return false;
  if (typeof value.transaction_type !== 'string' || !LABELS[value.kind][value.status]) return false;
  if (!Array.isArray(value.places) || !value.places.every(place => typeof place === 'string')) return false;
  if (!validAmount(value.amount) || !validAmount(value.monthly) || typeof value.ended_by_self !== 'boolean') return false;
  if (!Array.isArray(value.history) || !value.history.every(item => item && LABELS[value.kind][item.status]
    && (item.date === null || /^\d{4}-\d{2}-\d{2}$/.test(item.date)))) return false;
  return Array.isArray(value.listings) && value.listings.every(item => item && UUID.test(item.id) && typeof item.title === 'string'
    && ['jamsilsari','lotte'].includes(item.site));
}

function validAmount(value) {return value === null || (Number.isInteger(value) && value >= 0);}

export const listingHref = item => `${item.site === 'lotte' ? '../listing-detail.html' : 'listing.html'}?id=${encodeURIComponent(item.id)}`;

export function price(value) {
  const type = TYPES[value.transaction_type] || value.transaction_type;
  const amount = money(value.amount);
  if (['월세','단기임대'].includes(type)) return `보증금 ${amount}, ${type === '단기임대' ? '월 또는 주' : '월'} ${money(value.monthly)}`;
  return amount;
}
function money(value) {return formatManwonAmount(value) || (value === 0 ? '없음' : '전화로 확인');}
