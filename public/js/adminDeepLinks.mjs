const RETURN_KEY = 'lr_admin_return_hash';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const ROUTES = Object.freeze({
  'listing-requests': { section: 'pf-requests', kind: 'listing-request' },
  'site-inquiries': { section: 'inquiries', kind: 'site-inquiry' },
  'seek-requests': { section: 'inquiries', kind: 'seek-request' },
  'office-joins': { section: 'pf-offices', kind: 'office-join' },
  'office-joins-forget': { section: 'pf-offices', kind: 'office-join-forget' },
  'match-intros': { section: 'match-intros', kind: 'match-intro' },
  'site-feedback': { section: 'site-feedback', kind: 'site-feedback' },
  'imported-listings': { section: 'properties', kind: 'imported-listings' },
  'listings': { section: 'properties', kind: 'listings' },
  'new-listing': { section: 'properties', kind: 'new-listing' },
  'member-withdrawals': { section: 'member-withdrawals', kind: 'member-withdrawal' }
});

export const ADMIN_DEEP_LINKS = Object.freeze({
  listingRequests: '#listing-requests',
  siteInquiries: '#site-inquiries',
  memberWithdrawals: '#member-withdrawals'
});

export function parseAdminDeepLink(hash = '') {
  const fragment = String(hash).replace(/^#/, '');
  // Older count alerts link to this section without a record ID.
  const value = fragment === 'pf-requests' ? 'listing-requests' : fragment;
  const parts = value.split('/');
  if (parts.length > 2) return null;
  const [routeName, rawId = ''] = parts;
  if (!Object.hasOwn(ROUTES, routeName)) return null;
  const route = ROUTES[routeName];
  if (!route || (parts.length > 1 && route.kind.startsWith('office-join')) || (rawId && !UUID.test(rawId))) return null;
  return { ...route, id: rawId.toLowerCase() };
}

export function adminDeepLink(kind, id = '') {
  const routeName = Object.entries(ROUTES).find(([, route]) => route.kind === kind)?.[0];
  if (!routeName || (id && (kind.startsWith('office-join') || !UUID.test(id)))) throw new Error('관리자 링크 대상을 확인해 주세요.');
  return `#${routeName}${id ? `/${id.toLowerCase()}` : ''}`;
}

export function rememberAdminDeepLink(hash = globalThis.location?.hash, storage = globalThis.sessionStorage) {
  const route = parseAdminDeepLink(hash);
  if (!route || !storage) return false;
  storage.setItem(RETURN_KEY, adminDeepLink(route.kind, route.id));
  return true;
}

export function consumeAdminDeepLink(storage = globalThis.sessionStorage) {
  if (!storage) return '#dashboard';
  const hash = storage.getItem(RETURN_KEY) || '';
  storage.removeItem(RETURN_KEY);
  return parseAdminDeepLink(hash) ? hash : '#dashboard';
}
