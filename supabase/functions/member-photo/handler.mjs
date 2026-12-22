import {resolveMemberPhotoPath} from './policy.mjs';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const routePattern = new RegExp(`/member-photo/(${UUID})/(${UUID})/?$`);
const noStore = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'private, no-store, max-age=0, must-revalidate',
  'Pragma': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
};
const reply = (status, body = '') => new Response(body, {status, headers: noStore});

export function createMemberPhotoHandler({base, anonKey, serviceKey, fetchImpl = fetch}) {
  if (!base || !anonKey || !serviceKey) throw new Error('Member photo server configuration missing');
  const api = new URL(base);
  if (!['http:', 'https:'].includes(api.protocol) || api.username || api.password || api.search || api.hash) throw new Error('Invalid Supabase URL');
  return async request => {
    if (request.method === 'OPTIONS') return reply(204);
    if (request.method !== 'GET') return reply(405);
    const match = routePattern.exec(new URL(request.url).pathname);
    if (!match) return reply(404);
    const [, listingId, photoId] = match;

    const query = new URL('/rest/v1/pf_public_member_listings', api);
    query.searchParams.set('select', 'id,photo_paths');
    query.searchParams.set('id', `eq.${listingId}`);
    query.searchParams.set('limit', '1');
    const listing = await fetchImpl(query, {headers: {apikey: anonKey, Authorization: `Bearer ${anonKey}`}}).catch(() => null);
    if (!listing?.ok) return reply(503);
    const rows = await listing.json().catch(() => null);
    const objectPath = resolveMemberPhotoPath(listingId, photoId, rows);
    if (!objectPath) return reply(404);

    const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
    const object = await fetchImpl(new URL(`/storage/v1/object/authenticated/jamsilsari-member-photos/${encodedPath}`, api), {
      headers: {apikey: serviceKey, Authorization: `Bearer ${serviceKey}`},
    }).catch(() => null);
    if (!object?.ok) return reply(object?.status === 404 ? 404 : 503);
    if (object.headers.get('content-type')?.split(';', 1)[0] !== 'image/jpeg') return reply(502);
    return new Response(object.body, {status: 200, headers: {...noStore, 'Content-Type': 'image/jpeg'}});
  };
}
