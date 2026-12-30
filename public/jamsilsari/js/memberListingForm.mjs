import {FEE_ITEMS, dongOf, floorValid, hasBuilding, memberLegalFacts} from './legalListing.mjs';
import {readManwon,MONEY_MAX} from '../../js/utils/manwonInput.mjs';
import {foldDigits,readDecimal,textLength} from '../../js/utils/formInput.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const common = 'location area use floor total_floors move_in rooms baths approved_on parking parking_basis fee fee_basis direction direction_basis'.split(' ');
const prices = {매매:['price'], 전세:['deposit'], 월세:['deposit','rent']};
const numeric = new Set('area floor total_floors rooms baths parking fee price deposit rent'.split(' '));
const typedText = (value, limit, min = 1) => typeof value === 'string' && value === value.trim() && textLength(value) >= min && textLength(value) <= limit;
export const validMemberTitle = value => typedText(value,60,4);
export const validMemberDescription = value => value == null || (typeof value === 'string' && textLength(value) <= 1000);
export const memberMoneyField = key => ['price','deposit','rent','fee'].includes(key) || key.startsWith('fee_item_');
export const memberMoneyRules = (key,tx) => ({max:MONEY_MAX.member,min:key === 'price' || key === 'rent' || (key === 'deposit' && tx === '전세') ? 1n : 0n});
export function readMemberNumber(key,value,tx) {
  if (memberMoneyField(key)) {
    const result = readManwon(value,memberMoneyRules(key,tx));
    return result.error ? null : Number(result.value);
  }
  if (key === 'area') return readDecimal(value,{area:true,digits:12,min:0.01,max:Number(MONEY_MAX.member)});
  if (key === 'parking') return readDecimal(value,{digits:6,max:100000});
  const normalized = foldDigits(value);
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null;
}
const isDate = value => typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const optional = ['floor_band','fee_items','fee_unitemized','fee_includes'];
// Extra member-only rules on top of the shared disclosure check.
export const memberDisplayComplete = d => hasBuilding(d) && (d.fee_basis !== '사용량에 따라 부과' || Array.isArray(d.fee_includes));
// A hidden floor is kept in the private record, never in the public display.
export const hiddenFloorKnown = ({legal_display:d,mandate_basis:m}) => d.floor_band == null ? m.floor_actual === undefined : floorValid(m.floor_actual,d.total_floors);
const pick = (record, keys) => Object.fromEntries(keys.map(key => [key,record[key]]));

export function listingDraftFromForm(form) {
  const text = key => {
    const value = form.get(key);
    return typeof value === 'string' ? value.trim() : '';
  };
  const transaction_type = text('transaction_type');
  const priceKeys = Object.hasOwn(prices,transaction_type) ? prices[transaction_type] : [];
  const legal_display = Object.fromEntries([...common,...priceKeys].map(key => {
    const value = text(key);
    return [key,numeric.has(key) ? readMemberNumber(key,value,transaction_type) : value];
  }));
  const floor_actual = legal_display.floor;
  if (text('floor_band')) { delete legal_display.floor; legal_display.floor_band = text('floor_band'); }
  if (legal_display.fee_basis === '정액 관리비') {
    const items = FEE_ITEMS.map(key => [key,text(`fee_item_${key}`)]).filter(([,value]) => value)
      .map(([key,value]) => [key,readMemberNumber(`fee_item_${key}`,value,transaction_type)]);
    if (items.length) legal_display.fee_items = Object.fromEntries(items);
    if (form.get('fee_unitemized') === 'on') legal_display.fee_unitemized = true;
  }
  if (legal_display.fee_basis === '사용량에 따라 부과') {
    const includes = FEE_ITEMS.filter(key => form.get(`fee_include_${key}`) === 'on');
    if (includes.length) legal_display.fee_includes = includes;
  }
  const client_role = text('client_role');
  const kind = text('kind');
  const note = text('price_note');
  return {title:text('title'),transaction_type,legal_display,
    mandate_basis:{client_role,requested_on:text('requested_on'),scope:text('scope'),
      ...(client_role === '공동중개사무소' ? {co_broker_office:text('co_broker_office')} : {}),
      ...(text('floor_band') ? {floor_actual} : {})},
    price_basis:{kind,checked_on:text('checked_on'),...(note ? {note} : {})},
    co_brokerage:form.get('co_brokerage') === 'on',photo_paths:[]};
}

export function memberVisitPayload(input, today) {
  if (!input || !isDate(today) || !isDate(input.visited_on) || input.visited_on > today ||
      !typedText(input.visitor,30) || !typedText(input.scope,300)) return null;
  return pick(input,['visited_on','visitor','scope']);
}

export function validListingEvidence(mandate, price, today) {
  if (!isDate(today)) return false;
  if (!mandate || !['소유자','임차인','공동중개사무소'].includes(mandate.client_role) || !isDate(mandate.requested_on) || mandate.requested_on > today || !typedText(mandate.scope,300)) return false;
  const shared = mandate.client_role === '공동중개사무소';
  if (shared ? !typedText(mandate.co_broker_office,80) : mandate.co_broker_office != null) return false;
  if (!price || !['의뢰인 제시','계약서 확인','등기·공부 확인','기타'].includes(price.kind) || !isDate(price.checked_on) || price.checked_on > today || ((price.kind === '기타' || price.note != null) && !typedText(price.note,300))) return false;
  return true;
}

// A client-side usability check only; the RPC authorizes membership and validates again.
export function memberListingPayload(input, {officeId, today}) {
  if (!input || typeof officeId !== 'string' || !uuid.test(officeId) || !isDate(today)) return null;
  const {title, transaction_type, legal_display, mandate_basis, price_basis, co_brokerage, photo_paths, description} = input;
  const priceKeys = Object.hasOwn(prices,transaction_type) ? prices[transaction_type] : null;
  if (!priceKeys || !validMemberTitle(title) || !memberLegalFacts(legal_display,transaction_type) || !memberDisplayComplete(legal_display) || !dongOf(legal_display.location) || /\d\s*호(?![가-힣])/.test(legal_display.location)) return null;
  if (!validListingEvidence(mandate_basis, price_basis, today) || !hiddenFloorKnown(input)) return null;
  if (legal_display.fee_unitemized && !typedText(price_basis.note,300)) return null; // The reason stays in the private evidence.
  const mandate = mandate_basis;
  const price = price_basis;
  const shared = mandate.client_role === '공동중개사무소';
  if (typeof co_brokerage !== 'boolean' || !Array.isArray(photo_paths) || !validMemberDescription(description)) return null;
  const prefix = `member/${officeId}/`;
  if (photo_paths.some(path => typeof path !== 'string' || !path.startsWith(prefix) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpg|jpeg|png|webp)$/.test(path.slice(prefix.length)))) return null;
  return {title,transaction_type,legal_display:pick(legal_display,[...common,...priceKeys,...optional].filter(key => legal_display[key] != null)),
    mandate_basis:pick(mandate,['client_role','requested_on','scope',...(shared ? ['co_broker_office'] : []),...(legal_display.floor_band ? ['floor_actual'] : [])]),
    price_basis:pick(price,['kind','checked_on',...(price.note != null ? ['note'] : [])]),
    co_brokerage,photo_paths:[...photo_paths],...(description != null ? {description} : {})};
}
