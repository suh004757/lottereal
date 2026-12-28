const SOURCE = '국토교통부 건축물대장';
const FIELD_BY_LABEL = Object.freeze({
  '용도':'use',
  '사용승인일':'approved_on',
  '총층수':'total_floors',
  '주차대수':'parking',
});
const DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/;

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
  const badge = make('span','건축물대장',{class:'official-evidence'});
  badge.append(make('time',`${item.checkedOn.replaceAll('-','.')} 확인`,{datetime:item.checkedOn}));
  return badge;
}

export function separateVerifiedTotalFloors(facts,evidence,display) {
  if (!officialEvidenceForFact('총층수',evidence,display) || !Number.isInteger(display?.total_floors)) return facts;
  return facts.flatMap(([label,value]) => label === '층수' ? [
    ['해당 층',value.split(' / 총 ')[0]],['총층수',`${display.total_floors}층`],
  ] : [[label,value]]);
}