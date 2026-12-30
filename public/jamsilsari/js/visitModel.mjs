import {transactionType} from './platformListings.mjs';
import {SEEK_NEIGHBORHOODS} from './seekModel.mjs';
import {weeklyAmount} from './shortStayDisplay.mjs';

export const VISIT_VERSION = 'visit-074-v1';
export const VISIT_TIMES = {morning:'오전',afternoon:'오후',evening:'저녁 6시 이후'};
export const VISIT_REASONS = {traded:'이미 거래됐어요',dates:'그 날짜가 안 돼요',owner:'집주인 확인이 필요해요'};
export const VISIT_STATES = {new:'접수했어요',confirmed:'날짜를 정했어요',declined:'이번엔 어려워요',cancelled:'취소했어요'};
const dayFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const labelFormat = new Intl.DateTimeFormat('ko-KR',{timeZone:'UTC',weekday:'short'});
export const seoulDay = (now = Date.now()) => dayFormat.format(now);
export function dateLabel(day) {
  const date = new Date(`${day}T00:00:00Z`);
  return `${date.getUTCMonth()+1}월 ${date.getUTCDate()}일 (${labelFormat.format(date)})`;
}
export function visitDays(now) {
  const first = Date.parse(`${seoulDay(now)}T00:00:00Z`);
  return Array.from({length:14},(_,i) => new Date(first + (i+1)*86400000).toISOString().slice(0,10));
}
// Visit snapshots store weekly rent in won in amount, not in the monthly slot.
const visitWeeklyRent = value => Number.isSafeInteger(value.amount) && value.amount > 0 && value.monthly == null ? value.amount / 10000 : null;
export const visitWeeklyPrice = value => visitWeeklyRent(value) === null ? '주 임대료 확인 필요' : weeklyAmount(visitWeeklyRent(value));
export function similarHomes(target, rows) {
  const type = target.transaction_type;
  const gap = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a-b) : Infinity;
  return rows.filter(row => row.id !== target.listing_id && row.status && !row.status.completed &&
    row.closed_at == null && transactionType(row) === type).map(row => {
    const amount = type === '단기임대' ? row.legalDisplay?.weekly_rent : type === '매매' ? row.price : row.deposit ?? (type === '전세' ? row.price : null);
    const distance = gap(type === '단기임대' ? visitWeeklyRent(target) : target.amount,amount) + (type === '월세' ? 12*gap(target.monthly,row.monthly_rent) : 0);
    return {row,distance,local:Boolean(target.dong && row.dong === target.dong)};
  }).sort((a,b) => Number(b.local)-Number(a.local) || a.distance-b.distance || a.row.id.localeCompare(b.row.id)).slice(0,3).map(x => x.row);
}
export function visitSeekHref(value) {
  const params = new URLSearchParams({type:value.transaction_type});
  if (SEEK_NEIGHBORHOODS.includes(value.dong)) params.set('place',value.dong);
  if (value.transaction_type !== '단기임대' && Number.isFinite(value.amount) && value.amount > 0) params.set('maxPrice',value.amount);
  if (value.transaction_type === '월세' && Number.isFinite(value.monthly) && value.monthly > 0) params.set('maxRent',value.monthly);
  return `seek.html?${params}`;
}
