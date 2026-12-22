import {MEMBER_LISTINGS_ENABLED,MEMBER_INQUIRY_ROUTING_ENABLED,MEMBER_PHOTOS_ENABLED} from './config.mjs';
import {memberPhotoUrls} from './memberPhotoDelivery.mjs';

const SOURCE = 'pf_public_member_listings';
const LISTING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PROJECTION = 'id,transaction_type,legal_display,title,last_confirmed_at,operator_visited_on,operator_visit_scope,member_visited_on,member_visit_scope,office_name,office_address,registration_no,registered_phone,representative';

function readOptions(options = {}) {
  return {
    enabled: options.enabled ?? MEMBER_LISTINGS_ENABLED,
    photosEnabled: options.photosEnabled ?? MEMBER_PHOTOS_ENABLED,
    photoBaseUrl: options.photoBaseUrl ?? '',
  };
}

function projection(photosEnabled, inquiryEnabled = false) {
  return `${PROJECTION}${inquiryEnabled ? ',co_brokerage' : ''}${photosEnabled === true ? ',photo_paths' : ''}`;
}

function decoratePhotos(row, photosEnabled, photoBaseUrl) {
  if (!row || photosEnabled !== true) return row;
  const images = memberPhotoUrls(row, photoBaseUrl, true);
  const {photo_paths: _privatePaths, ...publicRow} = row;
  return {...publicRow, images};
}

export async function fetchPublicMemberListing(client,id,options = {}) {
  const {enabled,photosEnabled,photoBaseUrl} = readOptions(options);
  if (enabled !== true || typeof id !== 'string' || !LISTING_ID.test(id)) return null;
  const fields = projection(photosEnabled, MEMBER_INQUIRY_ROUTING_ENABLED);
  const {data,error} = await client.from(SOURCE).select(fields).eq('id',id).maybeSingle();
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null;
  if (error || (data !== null && (!data || data.id !== id.toLowerCase()))) throw new Error('Member listing unavailable');
  return decoratePhotos(data,photosEnabled,photoBaseUrl);
}

export async function fetchPublicMemberListings(client,options = {}) {
  const {enabled,photosEnabled,photoBaseUrl} = readOptions(options);
  if (enabled !== true) return [];
  const {data,error} = await client.from(SOURCE).select(projection(photosEnabled))
    .order('last_confirmed_at',{ascending:false}).order('id',{ascending:true}).limit(100);
  if (error?.code === 'PGRST205' || error?.code === '42P01') return [];
  if (error || !Array.isArray(data)) throw new Error('Member listings unavailable');
  return data.map(row => decoratePhotos(row,photosEnabled,photoBaseUrl));
}
