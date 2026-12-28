const SOURCE = Object.freeze({
  owner: {tier:'owner_listed', authority:'소유자 본인 확인'},
  delegate: {tier:'owner_listed', authority:'대리인, 위임 확인'},
  tenant: {tier:'tenant_listed', authority:'거주 임차인 확인'},
});

export const SUCCESS_ACTION_LABELS = Object.freeze([
  '손님 화면 보기',
  '다른 곳에도 올리기',
  '하나 더 올리기',
  '목록으로',
]);

export function confirmationValues({source='', visited=''} = {}) {
  const selected = SOURCE[source];
  if (!selected || !['yes','no'].includes(visited)) {
    return {tier:'', authority:'', delegationRequired:source === 'delegate', visitFields:false, visitNote:''};
  }
  const tenantVisit = source === 'tenant' && visited === 'yes';
  return {
    tier: source === 'tenant' ? 'tenant_listed' : visited === 'yes' ? 'site_visit' : selected.tier,
    authority:selected.authority,
    delegationRequired:source === 'delegate',
    visitFields:visited === 'yes' && source !== 'tenant',
    visitNote:tenantVisit ? '세입자 의뢰는 임차인 확인으로 저장합니다. 방문 사실은 이 확인 등급에 함께 저장할 수 없습니다.' : '',
  };
}

export function advertisingTermsValue(choice='', custom='') {
  if (choice === 'as_listed') return '적은 가격 그대로 광고';
  if (choice === 'negotiable') return '가격 조정 가능';
  if (choice === 'custom') return String(custom).trim();
  return '';
}

export function localDateValue(now = new Date()) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return '';
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2,'0');
  const day = String(now.getDate()).padStart(2,'0');
  return `${year}-${month}-${day}`;
}

export function inferConfirmationSource({tier='', authority=''} = {}) {
  if (tier === 'tenant_listed') return 'tenant';
  if (String(authority).includes('대리')) return 'delegate';
  return ['owner_listed','site_visit'].includes(tier) ? 'owner' : '';
}

export function inferAdvertisingChoice(value='') {
  if (value === '적은 가격 그대로 광고') return {choice:'as_listed',custom:''};
  if (value === '가격 조정 가능') return {choice:'negotiable',custom:''};
  return value ? {choice:'custom',custom:String(value)} : {choice:'',custom:''};
}
