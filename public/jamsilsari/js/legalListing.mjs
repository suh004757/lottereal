import {wonFromManwon as money} from './displayMoney.mjs';
import {shortStayFacts} from './shortStayDisplay.mjs';

export const STAMP_NOTE = '확인일은 광고주 사무소가 매물 상태를 마지막으로 확인한 날입니다. 방문 표시는 표시된 사무소가 해당 날짜에 방문한 기록으로, 잠실살이의 공식 인증이나 현재 거래 가능성·권리관계의 보증이 아닙니다.';
export const BROKER_FEE = '중개보수는 거래 유형·금액에 따른 법정 상한 이내에서 협의합니다.';
const tenant = Object.freeze({sublet:['세입자가 다시 빌려주는 집','집주인 동의 확인'],assignment:['지금 계약을 이어받는 집','집주인 동의 확인'],new_lease:['세입자가 나가고 집주인과 새로 계약하는 집','집주인 의뢰 확인']});
// 동네 고르기에 보이는 이름. 매물 등록은 이 목록으로 막지 않는다.
export const SERVICE_DONGS = ['잠실동','신천동','송파동','삼전동','석촌동','방이동','가락동','문정동','오금동','풍납동','거여동','마천동','장지동'];
// 법정동은 소재지(법정 표시 항목)의 첫 동 이름에서 읽는다. 없으면 null.
export const dongOf = location => String(location ?? '').match(/(?<![가-힣])[가-힣]+\d{0,2}동(?![가-힣])/)?.[0] ?? null;
export const tenantLabel = key => Object.hasOwn(tenant,key) ? tenant[key] : null;
const text = x => typeof x === 'string' && x === x.trim() && x.length > 0 && x.length <= 160 && !/^(미확인|확인 중|해당 없음|미정|[-–—])$/.test(x);
const number = (x,min=0,max=100000000000) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const integer = (x,min=0,max=100000) => Number.isInteger(x) && number(x,min,max);
const date = x => typeof x === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;

// Member and enhanced own ads share these exact disclosure rules and copy.
export const FEE_BASES = ['정액 관리비','사용량에 따라 부과','관리비 없음'];
export const FEE_ITEMS = ['공용','전기','수도','가스','난방','인터넷','TV','기타'];
export const PARKING_BASES = ['세대당','건축물대장상 총'];
export const FLOOR_BANDS = ['저층','중층','고층'];
export const FLOOR_CHOICES = [['','층 숫자 그대로'],...FLOOR_BANDS.map(band => [band,`${band}으로만 보여주기`])];
export const FLOOR_HINT = '집주인이 층을 숨기고 싶어 하면 저층, 중층, 고층 중에 고르세요. 실제 층은 우리 사무소만 봐요.';
// The office always records the real floor, even when buyers see only a band.
export const floorValid = (floor,total) => Number.isInteger(floor) && floor !== 0 && floor >= -100 && (!Number.isInteger(total) || floor <= total);
export const LOT = /(?<![가-힣])[가-힣]+\d{0,2}동\s+(산\s*)?\d+(-\d+)?(?![\d-]|\s*동)/;
// Apartments must name the building; "단일동" covers a one-building complex.
export const hasBuilding = d => !/아파트|공동주택/.test(d?.use ?? '') || /동\s+(?:산\s*)?\d+(?:-\d+)?[^\d-].*[\dA-Za-z가-힣]\s*동(?![가-힣])/.test(d?.location ?? '');
const round = x => Math.round(x * 10000) / 10000;
export function memberLegalFacts(d,type) {
  if (!d) return null;
  const banded = d.floor_band != null;
  if (banded ? (!FLOOR_BANDS.includes(d.floor_band) || d.floor != null) : false) return null;
  const facts = legalFacts({...d,...(banded ? {floor:1} : {}),parking:0},type);
  if (!facts || !LOT.test(d.location) || !PARKING_BASES.includes(d.parking_basis) || !(d.parking_basis === '세대당' ? number(d.parking,0,100) : integer(d.parking)) || !FEE_BASES.includes(d.fee_basis)) return null;
  if ((d.fee_basis === '관리비 없음') !== (d.fee === 0)) return null;
  const items = d.fee_items == null ? [] : typeof d.fee_items === 'object' && !Array.isArray(d.fee_items) ? Object.entries(d.fee_items) : null;
  if (!items || (d.fee_items != null && !items.length) || items.some(([key,value]) => !FEE_ITEMS.includes(key) || !number(value))) return null;
  if (items.length && d.fee_basis !== '정액 관리비') return null;
  const includes = d.fee_includes;
  if (includes != null && (d.fee_basis !== '사용량에 따라 부과' || !Array.isArray(includes) || !includes.length || new Set(includes).size !== includes.length || includes.some(key => !FEE_ITEMS.includes(key)))) return null;
  const rest = round(d.fee - items.reduce((sum,[,value]) => sum + value,0));
  if (rest < 0 || (d.fee_unitemized != null && d.fee_unitemized !== true) || (d.fee_unitemized && items.length)) return null;
  if (d.fee_basis === '정액 관리비' && d.fee >= 10 && !items.length && d.fee_unitemized !== true) return null;
  const shown = FEE_ITEMS.filter(key => Object.hasOwn(d.fee_items ?? {},key)).map(key => `${key} ${money(d.fee_items[key])}`);
  if (items.length && rest > 0) shown.push(`비목 미확인 ${money(rest)}`);
  const fee = d.fee_basis === '관리비 없음' ? '관리비 없음'
    : d.fee_basis === '사용량에 따라 부과' ? `월 평균 ${money(d.fee)} (사용량에 따라 부과)${includes ? `: ${FEE_ITEMS.filter(key => includes.includes(key)).join(' · ')} 포함` : ''}`
    : `월 ${money(d.fee)} (정액)${shown.length ? `: ${shown.join(' · ')}` : d.fee_unitemized ? ': 비목별 금액을 확인할 수 없음' : ''}`;
  return facts.map(([key,value]) => key === '관리비' ? [key,fee]
    : key === '주차대수' ? [key,`${d.parking_basis} ${d.parking}대`]
    : key === '층수' && banded ? [key,`${d.floor_band} / 총 ${d.total_floors}층`] : [key,value]);
}
// Old own-listing snapshots remain readable during the database rollout. Any snapshot
// containing a new key must satisfy the complete member rule set; partial upgrades fail closed.
export function ownLegalFacts(d,type) {
  if (type === '단기임대') return shortStayFacts(d,legalFacts,LOT);
  const enhanced = ['floor_band','parking_basis','fee_items','fee_unitemized','fee_includes'].some(key => d != null && Object.hasOwn(d,key));
  return enhanced ? memberLegalFacts(d,type) : legalFacts(d,type);
}
export function legalFacts(d,type) {
  if (!d || !['location','use','fee_basis','direction','direction_basis'].every(k=>text(d[k])) || !number(d.area,0.01) ||
      !integer(d.total_floors,1,500) || !integer(d.floor,-100,d.total_floors) || d.floor === 0 ||
      !(d.move_in === '즉시' || date(d.move_in)) || !integer(d.rooms) || !integer(d.baths) ||
      !date(d.approved_on) || !integer(d.parking) || !number(d.fee)) return null;
  const price = type === '매매' && number(d.price,0.01) && d.deposit == null && d.rent == null ? money(d.price)
    : type === '전세' && number(d.deposit,0.01) && d.price == null && d.rent == null ? `보증금 ${money(d.deposit)}`
    : type === '월세' && number(d.deposit) && number(d.rent,0.01) && d.price == null ? `보증금 ${money(d.deposit)} · 월 ${money(d.rent)}` : null;
  if (!price) return null;
  return [['소재지',d.location],['전용면적',`${d.area}㎡`],['거래예정가격',price],['용도',d.use],['거래형태',type],
    ['층수',`${d.floor < 0 ? '지하 '+Math.abs(d.floor) : d.floor}층 / 총 ${d.total_floors}층`],['입주가능일',d.move_in],
    ['방·욕실 수',`방 ${d.rooms}개 · 욕실 ${d.baths}개`],['사용승인일',d.approved_on],['주차대수',`${d.parking}대`],
    ['관리비',`${money(d.fee)} · ${d.fee_basis}`],['방향',`${d.direction} · ${/기준$/.test(String(d.direction_basis).trim()) ? String(d.direction_basis).trim() : `${d.direction_basis} 기준`}`]];
}
