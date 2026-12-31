const TRACKED_FIELDS = [
  'title', 'transactionType', 'price', 'deposit', 'monthlyRent', 'address', 'city',
  'district', 'contactName', 'contactPhone', 'contactEmail', 'description', 'images',
  'tier', 'intake_channel', 'authority', 'requested_on', 'advertising_terms',
  'area', 'use', 'total_floors', 'floor', 'floor_band', 'move_in', 'move_in_mode', 'move_in_date',
  'rooms', 'baths', 'approved_on', 'parking', 'parking_basis', 'fee', 'fee_basis',
  'direction', 'direction_basis', 'fee_unitemized', 'office_verified', 'tenant_method',
  'landlord_consent', 'landlord_instruction', 'price_confirmed', 'move_in_confirmed',
  'visited_on', 'visitor', 'visit_scope', 'visit_evidence',
  'fee_item_공용', 'fee_item_전기', 'fee_item_수도', 'fee_item_가스', 'fee_item_난방',
  'fee_item_인터넷', 'fee_item_TV', 'fee_item_기타'
];

function readControl(control) {
  if (!control) return '';
  if (control instanceof RadioNodeList) return control.value;
  return ['checkbox','radio'].includes(control.type) ? Boolean(control.checked) : control.value ?? '';
}

function readValues(source) {
  if (!source) return {};
  if (source.elements) return Object.fromEntries(TRACKED_FIELDS.map(name => [name,readControl(source.elements.namedItem(name))]));
  return Object.fromEntries(TRACKED_FIELDS.map(name => [name, source[name] ?? '']));
}

export function listingFormSnapshot(source) {
  return JSON.stringify(readValues(source));
}

export function hasUnsavedListingChanges(initialSnapshot, source) {
  return Boolean(initialSnapshot) && initialSnapshot !== listingFormSnapshot(source);
}

export function validateListingFields(source) {
  const values = readValues(source);
  const errors = {};
  if (!String(values.title).trim()) errors.title = '매물 이름을 입력해 주세요.';
  if (!String(values.transactionType).trim()) errors.transactionType = '거래 종류를 선택해 주세요.';
  // An online listing must show its real price, so a stand-in 1만원 is refused.
  if (['매매','전세'].includes(values.transactionType) && Number(values.price) === 1) errors.price = '실제 가격을 적어 주세요. 가격을 숨기려는 집은 사이트에 올리지 않고 손님에게 따로 소개합니다.';
  const email = String(values.contactEmail).trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.contactEmail = '이메일 주소를 확인해 주세요.';
  return errors;
}
