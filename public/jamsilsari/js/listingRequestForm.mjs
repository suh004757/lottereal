import {readManwon,moneyError} from '../../js/utils/manwonInput.mjs';
import {koreanPhone,phoneError,readDecimal,textLength as characters} from '../../js/utils/formInput.mjs';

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
export function formatManwon(value) {
  return readManwon(value).text ?? '';
}
export function submissionErrorMessage(error) {
  const detail = `${error?.code || ''} ${error?.message || ''} ${error?.details || ''}`;
  if (/duplicate|already|중복/i.test(detail)) return '같은 내용이 이미 접수되어 있습니다. 중복으로 보내지 않아도 됩니다.';
  if (/(하루|일일|daily|day).*(3|three|회|limit)|3.*(하루|daily|day|회)|too many/i.test(detail)) return '오늘 온라인 접수 3회를 모두 사용했어요. 급하면 전화해 주세요.';
  if (error?.code === 'P0001') return '잠시 접수할 수 없어요. 나중에 다시 시도하거나 전화해 주세요.';
  if (/^(22|23)/.test(error?.code || '')) return '보낸 조건이 접수 기준에 맞지 않아요. 입력을 확인하거나 전화해 주세요.';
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
    if (characters(value) > max) errors[key] = `${max}자를 넘었어요. ${max}자 이내로 적어 주세요.`;
    else if (key === 'address_text' && (characters(value) < min || !/[0-9０-９]/.test(value))) errors[key] = '동 이름만으로는 부족해요. 도로명과 건물번호 또는 번지를 적어 주세요.';
    else if (characters(value) < min) errors[key] = key === 'owner_name' ? '연락받을 분 이름을 적어 주세요.' : '매물이 있는 동 이름을 적어 주세요.';
    else if (value) payload[key] = value;
  }
  const complex = String(fields.complex_name ?? '').trim();
  if (characters(complex) > 100) errors.complex_name = '단지 이름은 최대 100자로 입력해 주세요.';
  else if (complex) payload.complex_name = complex;
  const phone = koreanPhone(fields.owner_phone,{maxLength:11});
  if (!phone) errors.owner_phone = phoneError(fields.owner_phone,11);
  else payload.owner_phone = phone;
  for (const [key,label] of Object.entries(AMOUNTS)) {
    const result = readManwon(fields[key]);
    if (result.error) {
      if (result.error !== 'empty' || REQUIRED_AMOUNTS[payload.transaction_type]?.includes(key)) errors[key] = moneyError(result.error,label);
    } else payload[key] = result.value.toString();
  }
  if (String(fields.area_m2 ?? '').trim()) {
    const area = readDecimal(fields.area_m2,{area:true,min:0.000001});
    if (area === null) errors.area_m2 = '면적은 0보다 큰 수를 적어 주세요. 정수 5자리, 소수 6자리까지 돼요. 예: 84.5';
    else payload.area_m2 = area;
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
