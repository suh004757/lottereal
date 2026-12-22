import {MEMBER_LISTINGS_ENABLED,MEMBER_INQUIRY_ROUTING_ENABLED} from './config.mjs';

const SOURCE = 'pf_public_member_listings';
const LISTING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function fetchPublicMemberListing(client,id,{enabled = MEMBER_LISTINGS_ENABLED} = {}) {
  if (enabled !== true || typeof id !== 'string' || !LISTING_ID.test(id)) return null;
  const fields = MEMBER_INQUIRY_ROUTING_ENABLED ? `${PROJECTION},co_brokerage` : PROJECTION;
  const {data,error} = await client.from(SOURCE).select(fields).eq('id',id).maybeSingle();
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null;
  if (error || (data !== null && (!data || data.id !== id.toLowerCase()))) throw new Error('Member listing unavailable');
  return data;
}
const PROJECTION = 'id,transaction_type,legal_display,title,last_confirmed_at,operator_visited_on,operator_visit_scope,member_visited_on,member_visit_scope,office_name,office_address,registration_no,registered_phone,representative';

export async function fetchPublicMemberListings(client,{enabled = MEMBER_LISTINGS_ENABLED} = {}) {
  if (enabled !== true) return [];
  const {data,error} = await client.from(SOURCE).select(PROJECTION)
    .order('last_confirmed_at',{ascending:false}).order('id',{ascending:true}).limit(100);
  if (error?.code === 'PGRST205' || error?.code === '42P01') return [];
  if (error || !Array.isArray(data)) throw new Error('Member listings unavailable');
  return data;
}
