export const STAMP_NOTE = '도장은 잠실살이가 의뢰·방문을 기록한 날짜예요. 공식 인증이나 지금 상태의 보증이 아닙니다.';
export const BROKER_FEE = '중개보수는 거래 유형·금액에 따른 법정 상한 이내에서 협의합니다.';
const tenant = Object.freeze({sublet:['세입자가 다시 빌려주는 집','집주인 동의 확인'],assignment:['지금 계약을 이어받는 집','집주인 동의 확인'],new_lease:['세입자가 나가고 집주인과 새로 계약하는 집','집주인 의뢰 확인']});
export const SERVICE_DONGS = ['잠실동','신천동','송파동'];
// 법정동은 소재지(법정 표시 항목)에서만 읽는다. 다른 동이면 null.
export const dongOf = location => String(location ?? '').match(/(잠실|신천|송파)동(?![가-힣])/)?.[0] ?? null;
export const tenantLabel = key => Object.hasOwn(tenant,key) ? tenant[key] : null;
const text = x => typeof x === 'string' && x === x.trim() && x.length > 0 && x.length <= 160 && !/^(미확인|확인 중|해당 없음|미정|[-–—])$/.test(x);
const number = (x,min=0,max=100000000000) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const integer = (x,min=0,max=100000) => Number.isInteger(x) && number(x,min,max);
const date = x => typeof x === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
const money = x => `${x.toLocaleString('ko-KR',{maximumFractionDigits:4})}만원`;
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
