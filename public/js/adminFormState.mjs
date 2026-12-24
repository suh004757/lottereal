const TRACKED_FIELDS = [
  'title', 'transactionType', 'price', 'deposit', 'monthlyRent', 'address', 'city',
  'district', 'contactName', 'contactPhone', 'contactEmail', 'description', 'images',
  'listingChannel', 'tier', 'intake_channel', 'authority', 'requested_on', 'advertising_terms',
  'area', 'use', 'total_floors', 'floor', 'move_in', 'rooms', 'baths', 'approved_on',
  'parking', 'fee', 'fee_basis', 'direction', 'direction_basis'
];

function readValues(source) {
  if (!source) return {};
  if (source.elements) {
    return Object.fromEntries(TRACKED_FIELDS.map(name => [name, source.elements.namedItem(name)?.value ?? '']));
  }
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
  const email = String(values.contactEmail).trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.contactEmail = '이메일 주소를 확인해 주세요.';
  return errors;
}
