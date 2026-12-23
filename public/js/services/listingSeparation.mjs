import {
  isJamsilsariPublicVerification,
  JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION,
  JAMSILSARI_PUBLIC_VERIFICATION_SOURCE
} from '../../jamsilsari/js/publicVerification.mjs';

const PAGE_SIZE = 100;
const LISTING_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let lastPublicCount = null;

async function publicVerificationRows(client) {
  if (!client) throw new Error('Supabase client unavailable');
  const rows = [];
  let cursor = '';
  while (true) {
    let request = client
      .from(JAMSILSARI_PUBLIC_VERIFICATION_SOURCE)
      .select(JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION)
      .order('listing_id')
      .limit(PAGE_SIZE);
    if (cursor) request = request.gt('listing_id', cursor);
    const {data, error} = await request;
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    const nextCursor = String(page.at(-1)?.listing_id || '');
    if (!nextCursor || nextCursor === cursor) throw new Error('Jamsilsari listing lookup did not advance');
    cursor = nextCursor;
  }
  return rows;
}

async function publicVerificationForId(client, id) {
  if (!client) throw new Error('Supabase client unavailable');
  const {data, error} = await client
    .from(JAMSILSARI_PUBLIC_VERIFICATION_SOURCE)
    .select(JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION)
    .eq('listing_id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function separateLotteRealListings(client, listings = []) {
  const original = Array.isArray(listings) ? listings : [];
  try {
    const publicIds = new Set((await publicVerificationRows(client))
      .filter(isJamsilsariPublicVerification)
      .map((row) => row.listing_id));
    lastPublicCount = publicIds.size;
    return {
      listings: original.filter((listing) => !publicIds.has(listing?.id)),
      jamsilsariPublicCount: publicIds.size,
      lookupSucceeded: true
    };
  } catch {
    lastPublicCount = null;
    return {listings: original, jamsilsariPublicCount: null, lookupSucceeded: false};
  }
}

export function getLastJamsilsariPublicListingCount() {
  return lastPublicCount;
}

export function shouldShowJamsilsariLink(enabled, publicCount) {
  return enabled === true && Number.isInteger(publicCount) && publicCount >= 3;
}

export async function resolveLotteRealListingChannelState(client, id) {
  if (typeof id !== 'string' || !LISTING_ID.test(id)) return 'unknown';
  try {
    const verification = await publicVerificationForId(client, id);
    return isJamsilsariPublicVerification(verification) ? 'jamsilsari' : 'lotte';
  } catch {
    return 'unknown';
  }
}

export async function resolveLotteRealListingChannelStates(client, listings = []) {
  const rows = Array.isArray(listings) ? listings : [];
  try {
    const publicIds = new Set((await publicVerificationRows(client))
      .filter(isJamsilsariPublicVerification)
      .map(row => row.listing_id));
    return rows.map(row => LISTING_ID.test(row?.id || '') && publicIds.has(row.id) ? 'jamsilsari' : 'lotte');
  } catch {
    return rows.map(() => 'unknown');
  }
}

export async function resolveLotteRealListingChannel(client, id) {
  const state = await resolveLotteRealListingChannelState(client, id);
  // Public detail routing intentionally keeps its legacy fail-open behavior.
  return state === 'unknown' ? 'lotte' : state;
}

export function jamsilsariDetailUrl(id) {
  const stableId = typeof id === 'string' && LISTING_ID.test(id) ? id.toLowerCase() : '';
  return `jamsilsari/listing.html?id=${encodeURIComponent(stableId)}`;
}
