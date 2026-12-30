import {
  isJamsilsariPublicVerification,
  JAMSILSARI_LEGACY_VERIFICATION_PROJECTION,
  JAMSILSARI_PUBLIC_VERIFICATION_SOURCE
} from '../../jamsilsari/js/publicVerification.mjs';
import { listingStatus } from '../../jamsilsari/js/listingStatus.mjs';

const PAGE_SIZE = 100;
const LISTING_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const stageProjection = `${JAMSILSARI_LEGACY_VERIFICATION_PROJECTION},publication_stage`;
const sharedAd = row => row?.tier === 'ad_unconfirmed' || row?.publication_stage === 'owner_confirmed';
async function readStage(read) {
  try { return await read(stageProjection); }
  catch (e) {
    if (!['42703','PGRST204'].includes(e?.code) || !/publication_stage/.test(e.message ?? '')) throw e;
    return read(JAMSILSARI_LEGACY_VERIFICATION_PROJECTION);
  }
}

async function publicVerificationRows(client, projection = JAMSILSARI_LEGACY_VERIFICATION_PROJECTION) {
  if (!client) throw new Error('Supabase client unavailable');
  const rows = [];
  let cursor = '';
  while (true) {
    let request = client
      .from(JAMSILSARI_PUBLIC_VERIFICATION_SOURCE)
      .select(projection)
      .order('listing_id')
      .limit(PAGE_SIZE);
    if (cursor) request = request.gt('listing_id', cursor);
    const {data, error} = await request;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Verification lookup unavailable');
    const page = data;
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    const nextCursor = String(page.at(-1)?.listing_id || '');
    if (!nextCursor || nextCursor === cursor) throw new Error('Jamsilsari listing lookup did not advance');
    cursor = nextCursor;
  }
  return rows;
}

async function publicVerificationForId(client, id, projection = JAMSILSARI_LEGACY_VERIFICATION_PROJECTION) {
  if (!client) throw new Error('Supabase client unavailable');
  const {data, error} = await client
    .from(JAMSILSARI_PUBLIC_VERIFICATION_SOURCE)
    .select(projection)
    .eq('listing_id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function separateLotteRealListings(client, listings = [], {showImported=false} = {}) {
  const original = Array.isArray(listings) ? listings : [];
  try {
    const rows = showImported ? await readStage(fields => publicVerificationRows(client,fields)) : await publicVerificationRows(client);
    const byId = new Map(rows.map(row => [row.listing_id,row]));
    const publicIds = new Set(rows
      .filter(isJamsilsariPublicVerification)
      .map((row) => row.listing_id));
    return {
      listings: original.filter(listing => !publicIds.has(listing?.id) || (showImported && sharedAd(byId.get(listing.id))))
        .map(listing => {
          const row = byId.get(listing?.id);
          if (!showImported || !sharedAd(row)) return listing;
          return row.tier === 'ad_unconfirmed' ? {...listing,advertisingReview:'required'}
            : {...listing,last_verified_at:row.verified_at};
        }),
      jamsilsariPublicCount: publicIds.size,
      lookupSucceeded: true
    };
  } catch {
    return {listings: showImported ? original.map(listing => ({...listing,advertisingReview:'unknown'})) : original,
      jamsilsariPublicCount: null, lookupSucceeded: false};
  }
}

export async function resolveLotteRealPublicPresentation(client,id) {
  if (!LISTING_ID.test(id ?? '')) return {channel:'lotte'};
  try {
    const row = await readStage(fields => publicVerificationForId(client,id,fields));
    return {channel:isJamsilsariPublicVerification(row) && listingStatus(row) ? 'jamsilsari' : 'lotte',
      advertisingReview:row?.tier === 'ad_unconfirmed' ? 'required' : undefined,
      advertisingFacts:row?.tier === 'ad_unconfirmed' ? row.legal_display : undefined,
      advertisingTransaction:row?.tier === 'ad_unconfirmed' ? row.transaction_type : undefined,
      staffVerifiedAt:row?.publication_stage === 'owner_confirmed' ? row.verified_at : undefined};
  } catch { return {channel:'lotte',advertisingReview:'unknown'}; }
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
