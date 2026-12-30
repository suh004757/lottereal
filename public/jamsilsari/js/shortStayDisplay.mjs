import {seoulToday} from '../../js/utils/shortStayAvailability.mjs';
import {wonFromManwon as money} from './displayMoney.mjs';

const fields = ['location','use','area','floor','total_floors','move_in','rooms','baths','approved_on','parking','parking_basis','direction','direction_basis','weekly_rent','weekly_fee','weekly_fee_items','deposit','cleaning_fee','minimum_weeks'];
const feeItems = ['인터넷·TV','공용부 청소','건물 공용 관리'];
const validMoney = (n, min = 0) => typeof n === 'number' && n >= min && n <= 100000000000 && Number(n.toFixed(4)) === n;

export const weeklyAmount = value => `주 ${money(value)}`;
export const shortStayMoveIn = (value, today = seoulToday()) => value === '즉시' ? '즉시 입주'
  : value < today ? '입주일 확인 필요' : `${value}부터 입주 가능`;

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
