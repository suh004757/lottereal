import {readManwon,moneyError,MONEY_MAX} from '../../js/utils/manwonInput.mjs';
import {koreanPhone,phoneError,textLength} from '../../js/utils/formInput.mjs';

export const SEEK_TYPES = ['전세','월세','매매','단기임대'];
export const SEEK_ROOMS = ['상관없어요','1개','2개','3개','4개 이상'];
export const SEEK_MOVE_INS = ['빨리','3개월 안','6개월 안','아직 몰라요'];
export const SEEK_NEEDS = ['주차','엘리베이터','반려동물','초등학교 가까이','지하철 가까이'];
export const SEEK_NEIGHBORHOODS = ['잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동'];
export const PUBLIC_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SEEK_BUDGET = {min:1n,max:MONEY_MAX.budget};
export const SEEK_MONTHLY = {min:1n,max:MONEY_MAX.monthly};
const oneOf = (value, values) => values.includes(value) ? value : '';
const uniqueFixed = (values, allowed, max) => [...new Set((values ?? []).filter(value => allowed.includes(value)))].slice(0,max);
export function formatManwon(value) {
  const result = readManwon(value,SEEK_BUDGET);
  return result.error ? '' : `${result.text} 이하`;
}
export function normalizeSeek(raw) {
  const type = oneOf(raw.transaction_type,SEEK_TYPES);
  const places = [...new Set((raw.places ?? []).map(value => String(value).trim()).filter(Boolean))].slice(0,3);
  const needs = uniqueFixed(raw.needs,SEEK_NEEDS,3);
  return {
    transaction_type:type,
    places,
    budget_manwon:readManwon(raw.budget_manwon,SEEK_BUDGET).value?.toString() ?? '',
    monthly_rent_manwon:readManwon(raw.monthly_rent_manwon,SEEK_MONTHLY).value?.toString() ?? '',
    rooms:oneOf(raw.rooms,SEEK_ROOMS),
    move_in:oneOf(raw.move_in,SEEK_MOVE_INS),
    needs,
    phone:koreanPhone(raw.phone,{maxLength:11}) ?? '',
    name:String(raw.name ?? '').trim(),
    publish_preview:Boolean(raw.publish_preview),
    privacy_consent:Boolean(raw.privacy_consent),
  };
}
export function validateSeek(raw) {
  const value = normalizeSeek(raw), errors = {};
  if (!value.transaction_type) errors.transaction_type = '거래 유형을 골라 주세요.';
  if (!value.places.length) errors.places = '검색 결과에서 단지나 동네를 눌러 선택해 주세요.';
  if ((raw.places ?? []).length > 3) errors.places = '단지나 동네는 3곳까지 고를 수 있어요.';
  if (!value.budget_manwon) errors.budget = moneyError(readManwon(raw.budget_manwon,SEEK_BUDGET).error,'최대 금액',SEEK_BUDGET);
  if (['월세','단기임대'].includes(value.transaction_type) && !value.monthly_rent_manwon) errors.monthly = moneyError(readManwon(raw.monthly_rent_manwon,SEEK_MONTHLY).error,'월세 최대 금액',SEEK_MONTHLY);
  if (!value.rooms) errors.rooms = '방 수를 골라 주세요.';
  if (!value.move_in) errors.move_in = '입주 시기를 골라 주세요.';
  if ((raw.needs ?? []).length > 3) errors.needs = '꼭 필요한 것은 3개까지 고를 수 있어요.';
  if (!value.phone) errors.phone = phoneError(raw.phone,11);
  if (textLength(value.name) > 30) errors.name = '이름이 너무 길어요. 30자 이내로 적어 주세요.';
  if (!value.privacy_consent) errors.privacy_consent = '개인정보 수집·이용에 동의해 주세요.';
  return {value,errors};
}
export function seekSummary(value) {
  const monthly = ['월세','단기임대'].includes(value.transaction_type) ? ` / 월세 ${formatManwon(value.monthly_rent_manwon)}` : '';
  const details = [value.rooms === '상관없어요' ? '' : `방 ${value.rooms}`,value.move_in === '아직 몰라요' ? '' : `${value.move_in} 입주`,...value.needs].filter(Boolean);
  return {type:value.transaction_type,places:value.places.join(', '),price:`${formatManwon(value.budget_manwon)}${monthly}`,details:details.join(', ')};
}
export function seekPayload(value) {
  return {
    p_transaction_type:value.transaction_type, p_places:value.places,
    p_budget_manwon:Number(value.budget_manwon),
    p_monthly_rent_manwon:['월세','단기임대'].includes(value.transaction_type) ? Number(value.monthly_rent_manwon) : null,
    p_rooms:value.rooms,p_move_in:value.move_in,p_needs:value.needs,p_phone:value.phone,p_name:value.name || null,
    p_privacy_version:value.privacy_consent ? 'seek-2026-12-27' : null,
    p_publication_version:value.publish_preview ? 'seek-public-2026-12-27' : null,
  };
}
export function publicSeek(row) {
  if (!row || !PUBLIC_UUID.test(row.id) || !SEEK_TYPES.includes(row.transaction_type)) return null;
  const places = Array.isArray(row.places) ? row.places.map(String).filter(Boolean).slice(0,3) : [];
  if (!places.length || !Number.isInteger(row.budget_manwon) || !Array.isArray(row.needs)) return null;
  return {...seekSummary({...row,places}),id:row.id,transaction_type:row.transaction_type,places};
}
