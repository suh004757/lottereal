import {TIERS} from './listingStatus.mjs';
const SOURCE = '국토교통부 건축물대장';
const FIELD_BY_LABEL = Object.freeze({
  '용도':'use',
  '사용승인일':'approved_on',
  '총층수':'total_floors',
  '주차대수':'parking',
});
const DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/;
const IMPORTED_FIELDS = {...FIELD_BY_LABEL,'소재지':['location'],'전용면적':['area'],'거래예정가격':['price','deposit','rent'],
  '해당 층':['floor','floor_band'],'입주가능일':['move_in'],'방·욕실 수':['rooms','baths'],
  '관리비':['fee','fee_basis','fee_items','fee_unitemized'],'방향':['direction','direction_basis']};

export function officialEvidenceForFact(label,evidence,display) {
  const field = FIELD_BY_LABEL[label];
  const item = field && evidence?.[field];
  if (!field || !item || Object.keys(item).some(key => !['source','checked_on'].includes(key)) ||
      item.source !== SOURCE || typeof item.checked_on !== 'string' || !DAY.test(item.checked_on) ||
      !Number.isFinite(Date.parse(item.checked_on)) || new Date(item.checked_on).toISOString().slice(0,10) !== item.checked_on ||
      (field === 'parking' && display?.parking_basis !== '건축물대장상 총')) return null;
  return {field,source:SOURCE,checkedOn:item.checked_on};
}

export function officialEvidenceBadge(label,evidence,display,make) {
  const item = officialEvidenceForFact(label,evidence,display);
  if (!item) return null;
  const badge = make('span','건축물대장 기준',{class:'official-evidence'});
  badge.append(make('time',`${item.checkedOn.replaceAll('-','.')} 확인`,{datetime:item.checkedOn}));
  return badge;
}

function importedField(field,provenance) {
  const item = field && provenance?.[field];
  return item?.source === '외부 광고' && typeof item.observed_on === 'string' && DAY.test(item.observed_on);
}

export function fieldEvidenceBadge(label,evidence,display,status,make,provenance) {
  const fields = [IMPORTED_FIELDS[label]].flat().filter(Boolean);
  if (fields.some(field => provenance?.[field]?.source === SOURCE && DAY.test(provenance[field].observed_on))) {
    return make('span','건축물대장 기준',{class:'official-evidence'});
  }
  const official = officialEvidenceBadge(label,evidence,display,make);
  if (official || status?.tier !== 'ad_unconfirmed' || !fields.some(field => importedField(field,provenance))) return official;
  return make('span',TIERS.ad_unconfirmed[0],{class:'official-evidence needs-broker-review'});
}

export function separateVerifiedTotalFloors(facts,evidence,display,status,provenance) {
  if ((!officialEvidenceForFact('총층수',evidence,display) && !['total_floors','floor','floor_band'].some(key => provenance?.[key])) || !Number.isInteger(display?.total_floors)) return facts;
  return facts.flatMap(([label,value]) => label === '층수' ? [
    ['해당 층',value.split(' / 총 ')[0]],['총층수',`${display.total_floors}층`],
  ] : [[label,value]]);
}