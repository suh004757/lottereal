import {formatAvailability,fromDayNumber,nextAvailableDate,seoulToday,toDayNumber} from '../../js/utils/shortStayAvailability.mjs';
import {wonFromManwon as money} from './displayMoney.mjs';

const fields = ['location','use','area','floor','total_floors','move_in','rooms','baths','approved_on','parking','parking_basis','direction','direction_basis','weekly_rent','weekly_fee','weekly_fee_items','deposit','cleaning_fee','minimum_weeks'];
const feeItems = ['인터넷·TV','공용부 청소','건물 공용 관리'];
const validMoney = (n, min = 0) => typeof n === 'number' && n >= min && n <= 100000000000 && Number(n.toFixed(4)) === n;

export const weeklyAmount = value => `주 ${money(value)}`;
export const shortStayMoveIn = (value, today = seoulToday()) => value === '즉시' ? '즉시 입주'
  : value < today ? '입주일 확인 필요' : `${value}부터 입주 가능`;

// Leased dates change more often than the ad, so the move-in date comes from the
// calendar. If it cannot be read, the ad's own date rules above still apply.
export async function attachLeasedPeriods(client, rows, today = seoulToday()) {
  const ids = rows.filter(row => row.property_type === '단기임대').map(row => row.id);
  if (!ids.length) return rows;
  try {
    const {data,error} = await client.from('listing_unavailable_periods').select('listing_id,starts_on,ends_on').in('listing_id',ids).gte('ends_on',today);
    if (error || !Array.isArray(data)) return rows;
    return rows.map(row => ids.includes(row.id) ? {...row,leasedPeriods:data.filter(period => period.listing_id === row.id)} : row);
  } catch { return rows; }
}
// Amounts in 만원, from the ad's own weekly terms.
export function stayCost(d, weeks) {
  const lease = (d.weekly_rent + d.weekly_fee) * weeks;
  return {lease,cleaning:d.cleaning_fee,total:lease + d.cleaning_fee};
}
// Days nobody can stay: leased days plus those before the ad's own move-in date.
// The move-in text and the calendar both read this, so they cannot disagree.
export function closedPeriods(row, today = seoulToday()) {
  const from = (row.legalDisplay ?? row.legal_display)?.move_in;
  return /^\d{4}-/.test(from ?? '') && from > today
    ? [...row.leasedPeriods,{starts_on:today,ends_on:fromDayNumber(toDayNumber(from) - 1)}] : row.leasedPeriods;
}
export function stayMoveIn(row, today = seoulToday()) {
  const d = row.legalDisplay ?? row.legal_display ?? {};
  if (!Array.isArray(row.leasedPeriods)) return shortStayMoveIn(d.move_in,today);
  return formatAvailability(nextAvailableDate(closedPeriods(row,today),today,(d.minimum_weeks || 1) * 7),today,'ko');
}

// Common housing fields are checked by the unchanged legacy validator. The
// synthetic zero fee and sale price are validation inputs only, never display.
export function shortStayFacts(d, legacyFacts, lot) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || Object.keys(d).some(k => !fields.includes(k)) ||
      ![null,'세대당','건축물대장상 총'].includes(d.parking_basis) ||
      !validMoney(d.weekly_rent,0.0001) || !validMoney(d.weekly_fee) || !validMoney(d.deposit) ||
      !validMoney(d.cleaning_fee) || !Number.isInteger(d.minimum_weeks) || d.minimum_weeks < 1 || d.minimum_weeks > 520 ||
      !lot.test(d.location ?? '') || /[0-9]\s*호($|실|[^가-힣])/.test(d.location ?? '')) return null;
  const {parking_basis,weekly_rent,weekly_fee,weekly_fee_items,deposit,cleaning_fee,minimum_weeks,...common} = d;
  const facts = legacyFacts({...common,price:1,fee:0,fee_basis:'관리비 없음'},'매매');
  if (!facts) return null;
  let breakdown = [];
  if (Object.hasOwn(d,'weekly_fee_items')) {
    if (!weekly_fee_items || typeof weekly_fee_items !== 'object' || Array.isArray(weekly_fee_items)) return null;
    const entries = Object.entries(weekly_fee_items);
    if (!entries.length || entries.some(([key,value]) => !feeItems.includes(key) || !validMoney(value,0.0001)) ||
        entries.reduce((sum,[,value]) => sum + Math.round(value * 10000),0) !== Math.round(weekly_fee * 10000)) return null;
    breakdown = feeItems.filter(key => Object.hasOwn(weekly_fee_items,key)).map(key => `${key} ${money(weekly_fee_items[key])}`);
  }
  const overrides = {
    '거래예정가격':weeklyAmount(weekly_rent), '거래형태':'단기임대', '입주가능일':shortStayMoveIn(d.move_in),
    '주차대수':parking_basis ? `${parking_basis} ${d.parking}대` : `${d.parking}대 (기준 확인 필요)`,
    '관리비':`${weeklyAmount(weekly_fee)}${breakdown.length ? ` (${breakdown.join(', ')})` : ''}`
  };
  return [...facts.map(([label,value]) => [label,overrides[label] ?? value]),
    ['반환 보증금',money(deposit)],['퇴거 청소비',`${money(cleaning_fee)} (계약당 1회)`],['최소 계약 기간',`${minimum_weeks}주`]];
}
