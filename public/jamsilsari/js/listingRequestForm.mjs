export const PROPERTY_TYPES = ['아파트','빌라','오피스텔','주택','사무실','상가','기타'];
export const OWNER_ROLES = ['소유자','소유자 가족','거주 임차인'];
export const REQUIRED_AMOUNTS = {매매:['price_manwon'], 전세:['deposit_manwon'], 월세:['deposit_manwon','monthly_rent_manwon'], 단기임대:[]};
export const AMOUNTS = {price_manwon:'매매가',deposit_manwon:'보증금',monthly_rent_manwon:'월세'};
export const COMPLEX_ADDRESSES = {
  '잠실엘스':'서울특별시 송파구 올림픽로 99',
  '리센츠':'서울특별시 송파구 올림픽로 135',
  '트리지움':'서울특별시 송파구 석촌호수로 61',
  '레이크팰리스':'서울특별시 송파구 잠실로 88',
  '잠실주공5단지':'서울특별시 송파구 송파대로 567',
  '파크리오':'서울특별시 송파구 올림픽로 435'
};
export function complexAutofill(name,current,previous = {},preset = null) {
  const street = Object.hasOwn(COMPLEX_ADDRESSES,name) ? COMPLEX_ADDRESSES[name] : '';
  const district = preset?.name === name ? preset.dong : street ? (name === '파크리오' ? '신천동' : '잠실동') : '';
  const suggested = {district,address_text:street ? `${street} ${name}` : ''};
  const values = {}, autofilled = {};
  for (const key of Object.keys(suggested)) {
    const present = String(current?.[key] ?? '');
    const canReplace = !present || present === previous?.[key];
    values[key] = canReplace ? suggested[key] : present;
    if (canReplace && suggested[key]) autofilled[key] = suggested[key];
  }
  return {values,autofilled};
}
const characters = text => [...text].length;
export function formatManwon(value) {
  const digits = String(value ?? '').replace(/\D/g,'').replace(/^0+(?=\d)/,'');
  if (!digits) return '';
  const amount = BigInt(digits), eok = amount / 10000n, man = amount % 10000n;
  return `${eok ? `${eok.toLocaleString('ko-KR')}억` : ''}${eok && man ? ' ' : ''}${man ? `${man.toLocaleString('ko-KR')}만` : ''}` || '0만';
}
export function submissionErrorMessage(error) {
  const detail = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`;
  if (/duplicate|already|중복/i.test(detail)) return '같은 내용이 이미 접수되어 있습니다. 중복으로 보내지 않아도 됩니다.';
  if (/(하루|일일|daily|day).*(3|three|회|limit)|3.*(하루|daily|day|회)|too many/i.test(detail)) return '오늘 온라인 접수 3회를 모두 사용했습니다. 급하면 전화해 주세요.';
  if (error?.code === 'P0001') return '잠시 접수할 수 없습니다. 나중에 다시 시도하거나 전화해 주세요.';
  if (/^(22|23)/.test(error?.code || '')) return '보낸 조건이 접수 기준에 맞지 않습니다. 입력을 확인하거나 전화해 주세요.';
  return '';
}
export function validateRequest(fields) {
  const payload = {}, errors = {};
  for (const [key, accepted] of Object.entries({transaction_type:Object.keys(REQUIRED_AMOUNTS), property_type:PROPERTY_TYPES, owner_role:OWNER_ROLES})) {
    if (!accepted.includes(fields[key])) errors[key] = '항목을 선택해 주세요.';
    else payload[key] = fields[key];
  }
  for (const [key,min,max] of [['address_text',5,200],['district',1,30],['owner_name',1,30],['description',0,1000]]) {
    const value = String(fields[key] ?? '').trim();
    if (characters(value) < min || characters(value) > max) errors[key] = `${min ? `${min}~` : '최대 '}${max}자로 입력해 주세요.`;
    else if (value) payload[key] = value;
  }
  const complex = String(fields.complex_name ?? '').trim();
  if (characters(complex) > 100) errors.complex_name = '단지 이름은 최대 100자로 입력해 주세요.';
  else if (complex) payload.complex_name = complex;
  const phone = String(fields.owner_phone ?? '').replace(/[ -]/g,'');
  if (!/^[0-9]{9,11}$/.test(phone)) errors.owner_phone = '연락 가능한 전화번호를 숫자 9~11자리로 입력해 주세요.';
  else payload.owner_phone = phone;
  for (const [key,label] of Object.entries(AMOUNTS)) {
    const value = String(fields[key] ?? '').trim();
    if (!value) {
      if (REQUIRED_AMOUNTS[payload.transaction_type]?.includes(key)) errors[key] = `${label}을(를) 입력해 주세요.`;
    } else if (!/^\d+$/.test(value) || BigInt(value) > 9223372036854775807n) errors[key] = '0 이상인 정수를 만원 단위로 입력해 주세요.';
    else payload[key] = BigInt(value).toString();
  }
  if (fields.area_m2 != null && fields.area_m2 !== '') {
    if (!/^\d{1,5}(\.\d{1,6})?$/.test(fields.area_m2) || Number(fields.area_m2) <= 0) errors.area_m2 = '0보다 큰 면적을 소수 여섯째 자리까지 입력해 주세요.';
    else payload.area_m2 = Number(fields.area_m2);
  }
  if (fields.available_from) {
    const value = fields.available_from;
    const date = new Date(`${value}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') || !Number.isFinite(+date) || date.toISOString().slice(0,10) !== value) errors.available_from = '유효한 날짜를 입력해 주세요.';
    else payload.available_from = value;
  }
  for (const key of ['privacy_consent','brokerage_consent']) {
    if (fields[key] !== true) errors[key] = '이 항목에 동의해 주세요.';
    else payload[key] = true;
  }
  // Optional details need their own consent; leaving them blank is always allowed.
  const optional = ['area_m2','available_from','description',...(payload.transaction_type === '단기임대' ? Object.keys(AMOUNTS) : [])];
  if (fields.optional_consent === false && optional.some(key => String(fields[key] ?? '').trim())) errors.optional_consent = '선택 정보를 보내려면 동의해 주세요. 동의하지 않으려면 선택 칸을 비워 주세요.';
  return {payload,errors};
}
