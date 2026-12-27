import {matchSeekListing, prepareSeekListings, matchPrice} from './adminSeekMatch.mjs';

const WEEK = 7 * 86400000;
const pair = (id, source, target) => JSON.stringify([id,source,target]);

export function introState(state, priceKey, now) {
  if (!state) return 'pending';
  if (state.decision === 'later') return Date.parse(state.decided_at) <= now - WEEK ? 'pending' : 'hidden';
  if (state.decision === 'skip' || state.outcome === 'mismatch') return state.price_key !== priceKey ? 'pending' : 'hidden';
  return state.decision === 'introduce' ? 'history' : 'hidden';
}

export async function loadIntroPages(api, kind) {
  const seen = new Set(), rows = [];
  for (let offset = 0; ; offset += 50) {
    const page = await api.rpc('pf_admin_match_intro_page',{p_kind:kind,p_offset:offset});
    if (!Array.isArray(page) || page.length > 50) throw new Error('Invalid introduction page');
    for (const row of page) {
      const key = kind === 'states' ? row?.seek_id && row.target_id && pair(row.seek_id,row.source,row.target_id) : row?.id;
      if (!key || seen.has(key)) throw new Error('Invalid introduction row');
      seen.add(key);
      rows.push(row);
    }
    if (page.length < 50) return rows;
  }
}

export function buildIntroCandidates({seeks,listings,requests,states,complexes}, now = Date.now()) {
  // The RPC already limits requests to new/reviewing and not yet published.
  const requestRows = requests.filter(r => (!r.status || ['new','reviewing'].includes(r.status)) && !r.published_listing_id)
    .map(r => ({id:r.id,property_type:r.transaction_type,address:r.address_text,district:r.district,
      price:r.price_manwon,deposit:r.deposit_manwon,monthly_rent:r.monthly_rent_manwon,
      visibility:'롯데부동산',category:r.property_type,move_in:r.available_from}));
  const prepared = [...listings.map(listing => ({listing,source:'listing'})),
    ...prepareSeekListings(requestRows,complexes).map(listing => ({listing,source:'request'}))];
  const stateByPair = new Map(states.map(s => [pair(s.seek_id,s.source,s.target_id),s]));
  const result = {pending:[],near:[],history:[]};
  for (const seek of seeks) {
    if (seek.status === 'done') continue;
    for (const {listing,source} of prepared) {
      const targetId = listing.row.id;
      const state = stateByPair.get(pair(seek.id,source,targetId));
      const priceKey = `${listing.budget}/${listing.monthly ?? '-'}`;
      const disposition = introState(state,priceKey,now);
      if (disposition === 'hidden') continue;
      const match = matchSeekListing(seek,listing);
      if (!match && disposition !== 'history') continue;
      const place = [listing.complex,listing.dong].find(p => p && seek.places.includes(p)) || listing.complex || listing.dong;
      const group = disposition === 'history' ? 'history' : match.near ? 'near' : 'pending';
      result[group].push({seek,listing,source,targetId,priceKey,state,place,reasons:match?.reasons ?? ['현재 조건과 달라요']});
    }
  }
  return result;
}

export function introMessage({place, listing}) {
  // Only a catalog place and structured trade terms, never title or address.
  return `안녕하세요, 롯데부동산입니다. ${place ? `${place} ` : ''}${listing.type} 매물(${matchPrice(listing)})을 소개해 드리려고 합니다. 관심 있으시면 연락 주세요.`;
}
