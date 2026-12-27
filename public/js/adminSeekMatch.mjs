import {COMPLEX_ADDRESSES} from '../jamsilsari/js/listingRequestForm.mjs';
import {SEEK_NEIGHBORHOODS} from '../jamsilsari/js/seekModel.mjs';
import {formatManwonAmount} from './utils/propertyPrice.mjs';

const TYPES = new Map([
  ['매매','매매'],['sale','매매'],['for sale','매매'],['전세','전세'],['jeonse','전세'],
  ['월세','월세'],['monthly','월세'],['monthly rent','월세'],['wolse','월세'],
  ['단기임대','단기임대'],['short-term rental','단기임대'],
]);
const text = value => String(value ?? '').normalize('NFKC').trim();
function amount(value) {
  const raw = text(value);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const number = Number(raw.replaceAll(',',''));
  return number > 0 && number <= Number.MAX_SAFE_INTEGER ? number : null;
}

export function listingMatchable(row) {
  return !row.closed_at && !row.admin_deleted_at && !row.deleted_at && !row.hidden_at && row.is_public !== false &&
    ['롯데부동산','잠실살이'].includes(row.visibility);
}

// property_listings stores 만원 even when currency is KRW. Legacy monthly rows
// use price for the deposit only when the rent is explicitly written in the text.
function terms(row, type) {
  const meta = row.metadata ?? {};
  if (type === '매매') return [amount(row.price),null];
  const deposit = row.deposit ?? meta.deposit;
  if (type === '전세') return [amount(deposit ?? row.price),null];
  const monthly = row.monthly_rent ?? meta.monthly_rent ?? meta.monthlyRent;
  // The normal short-stay price is weekly; never compare it to a monthly limit.
  // Without a stored monthly rent the listing is offered for checking, not counted.
  if (type === '단기임대') return [amount(deposit),amount(monthly)];
  const legacy = text(row.description).match(/월세\s*([\d,]+(?:\.\d+)?)\s*만\s*원/);
  return deposit != null ? [amount(deposit),amount(monthly ?? row.price)] :
    monthly == null && legacy ? [amount(row.price),amount(legacy[1])] : [null,null];
}

const space = value => text(value).replace(/\s+/g,'');
const dongsIn = value => SEEK_NEIGHBORHOODS.filter(dong => new RegExp(`(?:^|[^가-힣])${dong}(?![가-힣])`).test(value));
const variants = complex => [complex.name,complex.officialName].map(space).filter(Boolean);
function locationOf(row, complexes) {
  const address = text(row.address || row.location?.address);
  const district = text(row.district || row.location?.district);
  const dongs = dongsIn(`${address} ${district}`);
  const road = address.match(/(?:^|[\s])([가-힣0-9]+(?:로|길))\s*(\d+(?:-\d+)?)(?![0-9-])/);
  const addressNames = complexes.filter(c => variants(c).some(name => new RegExp(`${name}(?![0-9])`).test(space(address))) ||
    (road && COMPLEX_ADDRESSES[c.name]?.endsWith(` ${road[1]} ${road[2]}`)));
  // A title can identify the complex when it starts with its name, not when it
  // merely mentions a nearby complex (e.g. a villa near the complex).
  const titleNames = /인근|근처|부근|맞은편|건너편/.test(text(row.title)) ? [] :
    complexes.filter(c => variants(c).some(name => new RegExp(`^${name}(?![0-9])`).test(space(row.title))));
  const found = addressNames.length ? addressNames : titleNames;
  if (dongs.length > 1 || found.length > 1 || (dongs[0] && found[0] && dongs[0] !== found[0].dong)) return {};
  const complex = found[0];
  return {address,dong:dongs[0] || complex?.dong,complex:complex?.name};
}

export function prepareSeekListings(rows, complexes) {
  if (rows.some(row => !row.closed_at && !row.admin_deleted_at && row.visibility === '불러오지 못함')) throw new Error('Unknown listing visibility');
  return rows.filter(listingMatchable).flatMap(row => {
    const type = TYPES.get(text(row.property_type).toLowerCase());
    if (!type) return [];
    const [budget,monthly] = terms(row,type);
    if (!budget || (type === '월세' && !monthly)) return [];
    const unknownRent = type === '단기임대' && !monthly;
    return [{row,type,budget,monthly,unknownRent,...locationOf(row,complexes)}];
  });
}

export function matchSeekListing(seek, listing) {
  if (seek.status === 'done' || seek.transaction_type !== listing.type) return null;
  // A named complex and a neighborhood are independent, explicit choices.
  const place = seek.places.includes(listing.complex) ? listing.complex :
    seek.places.includes(listing.dong) ? listing.dong : null;
  const cap = amount(seek.budget_manwon);
  const monthlyCap = listing.monthly === null ? null : amount(seek.monthly_rent_manwon);
  if (!place || !cap || (listing.monthly !== null && !monthlyCap)) return null;
  const pairs = [[listing.budget,cap]];
  if (monthlyCap !== null) pairs.push([listing.monthly,monthlyCap]);
  if (pairs.some(([price,limit]) => price * 10 > limit * 11)) return null;
  const near = pairs.some(([price,limit]) => price > limit);
  return {near:near || listing.unknownRent,reasons:[`${listing.type} 일치`,`${place} 일치`,near ? '금액이 상한을 조금 넘어요' : listing.unknownRent ? '월세로 얼마인지 확인 필요' : '금액이 상한 안에 들어요']};
}

export function matchPrice(listing) {
  const format = value => Number.isInteger(value) ? formatManwonAmount(value) : `${value.toLocaleString('ko-KR',{maximumFractionDigits:10})}만원`;
  if (listing.unknownRent) return `보증금 ${format(listing.budget)}${amount(listing.row.price) ? ` / 등록 금액 ${format(amount(listing.row.price))}` : ''}`;
  if (listing.monthly !== null) return `보증금 ${format(listing.budget)} / 월세 ${format(listing.monthly)}`;
  return `${listing.type === '전세' ? '보증금 ' : ''}${format(listing.budget)}`;
}

export function matchDetails(seek, facts = {}, now = Date.now()) {
  const reasons = [];
  if (seek.rooms && seek.rooms !== '상관없어요') {
    const rooms = amount(facts.rooms);
    const wanted = Number(seek.rooms[0]);
    reasons.push(!Number.isInteger(rooms) ? '방 수 확인 필요' :
      (wanted === 4 ? rooms >= 4 : rooms === wanted) ? `방 ${rooms}개 맞음` : `방 ${rooms}개 (희망 ${seek.rooms})`);
  }
  if (seek.move_in && seek.move_in !== '아직 몰라요') {
    const move = facts.move_in;
    const today = new Date(now + 9 * 3600000).toISOString().slice(0,10);
    if (move === '즉시') reasons.push('즉시 입주 가능');
    else if (/^\d{4}-\d{2}-\d{2}$/.test(move ?? '') && move >= today) reasons.push(`입주 ${move} (희망: ${seek.move_in})`);
    else reasons.push('입주일 확인 필요');
  }
  for (const need of seek.needs ?? []) {
    const parking = facts.parking;
    reasons.push(need === '주차' && (amount(parking) || parking === 0 || parking === '0') ?
      amount(parking) ? `주차 ${parking}대 (${facts.parking_basis === 'total' ? '건물 전체' : '등록 정보'})` : '등록된 주차 0대' : `${need} 확인 필요`);
  }
  return reasons;
}

export function partitionSeekMatches(items, match) {
  const exact = [], near = [];
  for (const item of items) {
    const result = match(item);
    if (result) (result.near ? near : exact).push({item,...result});
  }
  return {exact,near};
}

// 049 orders by created_at and id and caps the result at 50. Read to the end,
// including when the last full page has exactly 50 rows. Reject repeated rows
// rather than silently reporting a partial count after an overlapping page.
export async function loadAllSeekPages(loadPage, status = null) {
  const rows = [], ids = new Set();
  for (let offset = 0; ; offset += 50) {
    const page = await loadPage({p_status:status,p_offset:offset,p_id:null});
    if (!Array.isArray(page) || page.length > 50) throw new Error('Unknown seeks');
    for (const row of page) {
      if (!row?.id || ids.has(row.id)) throw new Error('Overlapping seek pages');
      ids.add(row.id);
      rows.push(row);
    }
    if (page.length < 50) return rows;
  }
}

export function newSeekMatchCount(seeks, listings) {
  return seeks.filter(seek => seek.status === 'new' && listings.some(listing => matchSeekListing(seek,listing)?.near === false)).length;
}
