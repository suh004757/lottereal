import {FLOOR_BANDS, hasBuilding, memberLegalFacts} from '../jamsilsari/js/legalListing.mjs';
import {TIERS} from '../jamsilsari/js/listingStatus.mjs';
import {parcelFromAddress} from './buildingRegister.mjs';

const labels = {transaction_type:'거래 형태',location:'동과 지번',use:'용도',area:'전용면적',floor:'해당 층',total_floors:'총층수',move_in:'입주 가능일',rooms:'방 수',baths:'욕실 수',approved_on:'사용승인일',parking:'주차대수',parking_basis:'주차 기준',fee:'관리비',fee_basis:'관리비 기준',direction:'방향',direction_basis:'방향 기준',price:'매매가',deposit:'보증금',rent:'월세'};
const registerFields = {use:'mainUse',total_floors:'aboveFloors',approved_on:'approvalDate',parking:'parking'};
const text = x => typeof x === 'string' ? x.normalize('NFKC').trim() : undefined;
const num = (x,min,max = 1e11,integer = false) => typeof x === 'number' && x >= min && x <= max && (!integer || Number.isInteger(x));
const nonempty = x => x && x.length <= 160 && !/^(미확인|확인 중|해당 없음|미정|[-–—])$/.test(x);
const iso = x => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
export function importedAdDateRange(row, now = new Date()) {
  const seoulDay = value => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(value);
  const today = seoulDay(now);
  const imported = new Date(row.imported_at);
  const registered = iso(row.facts.source_registered_on) ? row.facts.source_registered_on :
    Number.isFinite(+imported) ? seoulDay(imported) : today;
  const last = new Date(Date.parse(registered) + 30 * 86400000).toISOString().slice(0,10);
  return {min:registered > today ? registered : today,max:last};
}
const level = x => {
  if (typeof x === 'number') return x;
  const m = /^(지하\s*)?(-?\d+)\s*층?$/.exec(text(x) || '');
  return m ? (m[1] ? -Math.abs(Number(m[2])) : Number(m[2])) : undefined;
};
const count = x => typeof x === 'number' ? x : /^\d+(?:\.\d+)?$/.test(text(x)) ? Number(x) : undefined;
const adRooms = x => count(x) ?? (/방\s*(\d+)|^(\d+)\s*개$/.exec(text(x) || '')?.slice(1).find(Boolean) || ({원룸:1,투룸:2,쓰리룸:3})[text(x)]);
const parcelPattern = /^([가-힣]+[0-9]{0,2}동) (?:산 ?)?[0-9]+(?:-[0-9]+)?(?![\s\S])/u;
const buildingPattern = /^[0-9A-Za-z가-힣-]{1,18}동(?![\s\S])/u;
const unitPattern = /\d+\s*호(?:실|$|[^가-힣])/u;
const homeKind = use => /상가\s*주택/.test(use) ? '상가주택' : /다세대|연립|빌라/.test(use) ? '빌라' : /다가구|단독/.test(use) ? '단독주택' : /아파트/.test(use) ? '아파트' : /오피스텔/.test(use) ? '오피스텔' : use;

export function importedAdFacts(row, register, parkingBasis, buildingDong) {
  const ad = row.facts;
  const tx = ad.transaction_type;
  const room = adRooms(ad.rooms);
  const move = text(ad.move_in);
  const korean = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s*이후)?$/.exec(move || '');
  const fee = typeof ad.fee === 'number' ? ad.fee / 10000 : undefined;
  const parcel = typeof ad.address === 'string' && parcelPattern.exec(ad.address);
  const location = parcel ? ad.address : undefined;
  const building = buildingPattern.test(buildingDong ?? '') ? buildingDong : undefined;
  const band = FLOOR_BANDS.includes(text(ad.floor)) ? text(ad.floor) : undefined;
  const payload = {
    transaction_type:tx,location,
    use:text(ad.use),area:ad.area,...(band ? {floor_band:band} : {floor:level(ad.floor)}),total_floors:level(ad.total_floors),
    move_in:['즉시','즉시 입주'].includes(move) ? '즉시' : korean ? `${korean[1]}-${korean[2].padStart(2,'0')}-${korean[3].padStart(2,'0')}` : move,
    rooms:room == null ? undefined : Number(room),baths:ad.baths,approved_on:text(ad.approved_on),
    parking:count(ad.parking),parking_basis:parkingBasis ?? (count(ad.parking) === 0 ? '세대당' : undefined),fee,
    fee_basis:fee === 0 ? '관리비 없음' : fee > 0 ? '정액 관리비' : undefined,
    direction:text(ad.direction),direction_basis:text(ad.direction_basis),
    ...(tx === '매매' ? {price:ad.price} : tx === '전세' ? {deposit:ad.deposit} : tx === '월세' ? {deposit:ad.deposit,rent:ad.rent} : {}),
  };
  if (fee >= 10) payload.fee_unitemized = true;
  const provenance = {};
  const choose = (key,value) => {
    if (value != null && value !== '' && value !== '대장에 없음') {
      if (payload[key] !== value || (key === 'parking' && payload.parking_basis !== '건축물대장상 총')) provenance[key] = 'register';
      payload[key] = value;
      if (key === 'parking') payload.parking_basis = '건축물대장상 총';
    } else if (register && payload[key] != null) provenance[key] = 'review';
  };
  for (const [key,from] of Object.entries(registerFields)) choose(key,register?.building?.[from]);
  if (!band) choose('floor',register?.unit?.floor);
  choose('area',register?.unit?.area);
  for (const {field} of row.checks || []) {
    const key = field === 'address' ? 'location' : field === 'floor' && band ? 'floor_band' : field;
    if (key !== 'transaction_type' && payload[key] != null && !provenance[key]) provenance[key] = 'review';
  }
  const valid = {transaction_type:['매매','전세','월세'].includes(tx), location:!!location,
    use:nonempty(payload.use),area:num(payload.area,.01),floor:band || (num(payload.floor,-100,500,true) && payload.floor !== 0 && !(payload.floor > payload.total_floors)),
    total_floors:num(payload.total_floors,1,500,true),move_in:payload.move_in === '즉시' || iso(payload.move_in),rooms:num(payload.rooms,0,100000,true),
    baths:num(payload.baths,0,100000,true),approved_on:iso(payload.approved_on),parking:num(payload.parking,0,payload.parking_basis === '세대당' ? 100 : 100000,payload.parking_basis === '건축물대장상 총'),
    parking_basis:['세대당','건축물대장상 총'].includes(payload.parking_basis),fee:num(fee,0),fee_basis:!!payload.fee_basis,
    direction:nonempty(payload.direction),direction_basis:nonempty(payload.direction_basis),
    price:tx !== '매매' || num(payload.price,.01),deposit:!['전세','월세'].includes(tx) || num(payload.deposit,tx === '전세' ? .01 : 0),rent:tx !== '월세' || num(payload.rent,.01)};
  const missing = Object.keys(valid).filter(key => !valid[key]).map(key => labels[key]);
  if (!hasBuilding({use:payload.use,location:building ? `${location ?? '가상동 0'} ${building}` : ''})) missing.push('건물 동');
  const privateUnit = text(row.unit_note);
  for (const key of ['use','direction','direction_basis']) {
    const value = payload[key];
    if (value && (unitPattern.test(value) || (privateUnit && value.includes(privateUnit)))) missing.push(labels[key]);
  }
  if (payload.floor > payload.total_floors) missing[missing.indexOf(labels.floor)] = '해당 층 (총층수 이하)';
  const facts = missing.length ? null : memberLegalFacts(payload,tx);
  if (!missing.length && !facts) missing.push('법정 표시 항목');
  return {facts,missing,payload:{...payload,...(building ? {building_dong:building} : {})},provenance,
    title:[parcel?.[1],homeKind(payload.use),tx].filter(Boolean).join(' ')};
}

export function importedRegisterQuery(row, buildingDong) {
  if (!parcelPattern.test(row.facts.address ?? '')) return null;
  const parcel = parcelFromAddress(row.facts.address);
  if (!parcel || parcel.outside) return null;
  const unit = text(row.unit_note);
  return {...parcel,...(buildingPattern.test(buildingDong ?? '') ? {buildingDong} : {}),...(unit && /^[\dA-Za-z가-힣-]{1,18}$/u.test(unit) ? {unit} : {})};
}
export function importedRegisterResult(result) {
  const building = result?.buildings?.[result.selected];
  return {building,
    unit:building && result?.units?.length === 1 ? result.units[0] : undefined};
}
export const [AD_UNCONFIRMED_LABEL, AD_UNCONFIRMED_DESCRIPTION] = TIERS.ad_unconfirmed;
