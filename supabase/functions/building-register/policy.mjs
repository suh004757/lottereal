const dongs = new Map(Object.entries({잠실동:'10100',신천동:'10200',풍납동:'10300',송파동:'10400',석촌동:'10500',삼전동:'10600',가락동:'10700',문정동:'10800',장지동:'10900',방이동:'11100',오금동:'11200',거여동:'11300',마천동:'11400'}));
const trim = value => typeof value === 'string' ? value.trim() : '';
export const CACHE_DAYS = 30;

export function parseLookup(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !['dong','lot','buildingDong','unit','buildingIndex'].includes(k))) return {error:'input'};
  const {dong,lot,buildingDong = '',unit = '',buildingIndex} = value;
  if ([dong,lot,buildingDong,unit].some(v => typeof v !== 'string')) return {error:'input'};
  const bjdongCd = dongs.get(dong.trim());
  if (!bjdongCd) return {error:'district'};
  const match = /^(산\s*)?(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/.exec(lot.trim());
  if (!match || Number(match[2]) === 0 || (buildingDong.trim() && !/^[\da-z가-힣 -]{1,40}$/i.test(buildingDong.trim())) ||
      (unit.trim() && !/^[\da-z가-힣-]{1,16}\s*(?:호)?$/i.test(unit.trim())) ||
      (buildingIndex !== undefined && (!Number.isSafeInteger(buildingIndex) || buildingIndex < 0))) return {error:'input'};
  return {parcel:{bjdongCd,platGbCd:match[1] ? '1' : '0',bun:match[2].padStart(4,'0'),ji:(match[3] || '').padStart(4,'0')},buildingDong:buildingDong.trim(),unit:unit.trim(),buildingIndex};
}

const number = (v, min = 0, integer = true) => {
  if (typeof v !== 'number' && !/^\d+(?:\.\d+)?$/.test(trim(v))) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && (!integer || Number.isSafeInteger(n)) ? n : null;
};
function approval(v) {
  if (!['number','string'].includes(typeof v) || !/^\d{8}$/.test(String(v).trim())) return null;
  const date = String(v).trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const ms = Date.parse(date);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === date ? date : null;
}

export function normalizeTitles(rows, text) {
  text ??= v => trim(v) || null;
  return rows.filter(row => (row.mainAtchGbCd === 0 || trim(row.mainAtchGbCd) === '0' || trim(row.mainAtchGbCdNm) === '주건축물') &&
    String(row.mainAtchGbCd) !== '1' && !trim(row.mainAtchGbCdNm).includes('부속')).map(row => {
    const parking = ['indrAutoUtcnt','oudrAutoUtcnt','indrMechUtcnt','oudrMechUtcnt'].map(k => number(row[k]));
    const total = parking.every(n => n !== null) ? parking.reduce((a,b) => a+b,0) : null;
    const lifts = [number(row.rideUseElvtCnt),number(row.emgenUseElvtCnt)];
    return {name:text(row.bldNm),dong:text(row.dongNm),mainUse:text(row.mainPurpsCdNm),otherUse:text(row.etcPurps),
      aboveFloors:number(row.grndFlrCnt),belowFloors:number(row.ugrndFlrCnt),approvalDate:approval(row.useAprDay),
      ...(row.strctCdNm !== undefined ? {structure:text(row.strctCdNm)} : {}),
      households:number(row.hhldCnt),families:number(row.fmlyCnt),parking:total === 0 ? '대장에 없음' : total,
      elevators:lifts.every(n => n !== null) ? lifts[0] + lifts[1] : null};
  });
}
const identifier = (value, suffix) => trim(value).replace(/\s/g,'').replace(suffix,'').replace(/^0+(?=\d)/,'').toUpperCase();
export const buildingId = value => identifier(value,/동$/);
const unitId = value => identifier(value,/호$/);

export function selectBuilding(buildings, {buildingIndex,buildingDong}) {
  if (buildingIndex !== undefined) {
    const row = buildings[buildingIndex];
    return row && buildingId(row.dong) === buildingId(buildingDong) ? buildingIndex : null;
  }
  return buildings.length === 1 && (!buildingDong || buildingId(buildings[0].dong) === buildingId(buildingDong)) ? 0 : null;
}

export function normalizeUnit(rows, {unit,building,buildings,buildingDong}) {
  const dong = buildingId(building.dong);
  const ambiguous = buildings.filter(b => buildingId(b.dong) === dong).length > 1;
  const unique = new Map();
  for (const row of rows) {
    if (unitId(row.hoNm) !== unitId(unit) || !['1','전유'].includes(String(row.exposPubuseGbCd ?? trim(row.exposPubuseGbCdNm)))) continue;
    const rowDong = buildingId(row.dongNm);
    if (rowDong !== (dong || buildingId(buildingDong))) continue;
    if (ambiguous && (!building.name || trim(row.bldNm) !== building.name || buildings.filter(b => buildingId(b.dong) === dong && b.name === building.name).length !== 1)) continue;
    const level = String(row.flrNo ?? '').trim();
    let floor = /^-?\d{1,4}$/.test(level) ? Number(level) : null;
    const floorKind = String(row.flrGbCd ?? '').trim();
    if (floorKind === '10' || trim(row.flrGbCdNm).startsWith('지하')) floor = floor == null ? null : -Math.abs(floor);
    if (floor === 0) floor = null;
    const area = number(row.area,0.000001,false);
    if (floor !== null || area !== null) unique.set(`${floor}/${area}`, {floor,area});
  }
  return [...unique.values()].sort((a,b) => (a.floor ?? Infinity) - (b.floor ?? Infinity));
}

export function parsePage(value) {
  const {header,body} = value?.response ?? {};
  const code = header?.resultCode;
  if (code === '03') return {count:0,rows:[]};
  if (typeof code !== 'string' || (code === '00' && !body)) return {error:'format'};
  if (code !== '00') return {error:code === '22' ? 'limit' : 'busy'};
  const count = number(body.totalCount);
  const items = body.items === '' ? '' : body.items?.item;
  const rows = Array.isArray(items) ? items : items === '' ? [] : items && typeof items === 'object' ? [items] : null;
  if (count === null || !rows || rows.length > 100 || rows.length > count || !rows.every(r => r && typeof r === 'object' && !Array.isArray(r))) return {error:'format'};
  return {count,rows};
}
