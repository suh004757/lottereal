import {dongOf} from './legalListing.mjs';
import {listingStatus} from './listingStatus.mjs';
import {
  isJamsilsariPublicVerification,
  JAMSILSARI_LEGACY_VERIFICATION_PROJECTION,
  JAMSILSARI_OFFICIAL_EVIDENCE_PROJECTION,
  JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION,
  JAMSILSARI_PUBLIC_VERIFICATION_SOURCE
} from './publicVerification.mjs';
import {PUBLIC_LISTING_SELECT_FIELDS} from '../../js/publicListingFields.mjs';
import {getPublicListingFromSupabase} from '../../js/services/publicListingRepository.mjs';
import {attachListingNumbers} from '../../js/utils/listingNumber.mjs';
import {formatListingDisplayPrice} from '../../js/utils/propertyPrice.mjs';
import {money} from './complexData.mjs';
import {quoteLease, leaseDays, LEASE_TERMS, SHORTSTAY_LISTING_ID} from '../../js/utils/leaseQuote.mjs';
import {weeklyAmount} from './shortStayDisplay.mjs';

export const TYPES = ['매매','전세','월세','단기임대'];
export const isListingId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const safeFields = PUBLIC_LISTING_SELECT_FIELDS.filter(key => !['latitude','longitude','last_verified_at','created_at'].includes(key)).join(',');
const projection = JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION;
const source = JAMSILSARI_PUBLIC_VERIFICATION_SOURCE;
const amount = val => (typeof val === 'number' || typeof val === 'string' && val.trim()) && Number.isFinite(Number(val)) && Number(val) >= 0 ? Number(val) : null;
export function transactionType(row) {
  return TYPES.includes(row.transaction_type) ? row.transaction_type : TYPES.find(type => String(row.property_type || '').includes(type)) || '';
}
export function listingPrice(row) {
  const type = transactionType(row);
  if (type === '단기임대' && Number.isFinite(row.legalDisplay?.weekly_rent)) return weeklyAmount(row.legalDisplay.weekly_rent);
  const price = type === '전세' ? row.deposit ?? row.price : row.price;
  if (['매매','전세'].includes(type) && Number.isFinite(price)) return money(price);
  return formatListingDisplayPrice({...row, property_type:type, price:type === '전세' ? row.deposit ?? row.price : row.price}, {emptyLabel:true});
}
export function comparablePrice(row) {
  const type = transactionType(row);
  if (type === '단기임대') return amount(row.legalDisplay?.weekly_rent);
  if (type === '월세') return amount(row.monthly_rent ?? (row.deposit != null ? row.price : null));
  return amount(type === '전세' ? row.deposit ?? row.price : row.price);
}
export function monthlyCosts(row) {
  // Legacy public projection has no generic fee fields. Missing amounts stay unknown.
  // Short stays are quoted per week, so four weeks come from the published ad itself.
  const short = transactionType(row) === '단기임대', terms = row.legalDisplay ?? row.legal_display;
  const fourWeeks = value => Number.isFinite(value) ? value * 4 : null;
  const rent = short ? fourWeeks(terms?.weekly_rent) : amount(row.legal_display?.rent ?? comparablePrice(row));
  const maintenance = short ? fourWeeks(terms?.weekly_fee) : amount(row.maintenance_fee ?? row.legal_display?.fee);
  const fixed = amount(row.fixed_fees);
  const amounts = [rent,maintenance,fixed].filter(value => value !== null);
  const known = amounts.length ? amounts.reduce((sum,value) => sum + value) : null;
  const missing = ['임대료','관리비','기타 고정비'].filter((_,i) => [rent,maintenance,fixed][i] === null);
  return {rent, maintenance, fixed, known, missing, monthly:missing.length ? null : known};
}
export const costNote = missing => missing.length ? `${missing.join('·')}는 별도로 확인해 주세요.` : '';
export const costManwon = value => value === null ? '확인 필요' : `${value.toLocaleString('ko-KR',{maximumFractionDigits:4})}만원`;
export function periodCosts(row, start, end) {
  if (transactionType(row) !== '단기임대' || row.id !== SHORTSTAY_LISTING_ID || !leaseDays(start,end)) return null;
  const terms = row.legalDisplay;
  // Never quote stale hardcoded daily terms against a different ad snapshot.
  if (!terms || terms.weekly_rent * 10000 !== LEASE_TERMS.weeklyRent || terms.weekly_fee * 10000 !== LEASE_TERMS.weeklyMaintenance ||
      terms.deposit * 10000 !== LEASE_TERMS.deposit || terms.cleaning_fee * 10000 !== LEASE_TERMS.cleaning ||
      terms.minimum_weeks * 7 !== LEASE_TERMS.minDays) return null;
  const quote = quoteLease(start,end);
  if (!quote.ok) return null;
  const fixed = amount(row.fixed_fees), known = quote.rent + quote.maintenance + quote.cleaning;
  return {rentAndMaintenance:quote.rent + quote.maintenance, known, cleaning:quote.cleaning, fixed, days:quote.days,
    total:fixed === null ? null : known + fixed * 10000};
}
export function mapEnabled({key, cspApproved} = {}) {
  return cspApproved === true && typeof key === 'string' && /^[a-f0-9]{32}$/i.test(key);
}
const publishable = isJamsilsariPublicVerification;
// An imported ad is as old as the ad itself, not as the day we copied it here.
const adDated = (row,status) => {
  const day = status.tier === 'ad_unconfirmed' ? Date.parse(`${row.ad_registered_on}T00:00:00+09:00`) : NaN;
  return Number.isFinite(day) ? {...status,verifiedAt:new Date(day).toISOString()} : status;
};
const withDisplay = (row,v,status) => {
  const d=v.legal_display;
  return {...row,transaction_type:v.transaction_type,status:adDated(row,status),legalDisplay:d,tenantMethod:v.tenant_method,dong:dongOf(d?.location),
    officialFieldEvidence:v.official_field_evidence,
    publicationStage:v.publication_stage,
    importedFieldProvenance:v.imported_field_provenance,
    ...(d ? {price:d.price ?? null,deposit:d.deposit ?? null,monthly_rent:d.rent ?? null,maintenance_fee:d.fee} : {})};
};
function compareVerification(a,b) {
  return Date.parse(a?.verified_at) - Date.parse(b?.verified_at);
}
export function selectListings(listings, verifications, options = {}) {
  const latest = new Map();
  for (const row of verifications) {
    if (!Number.isFinite(Date.parse(row.verified_at))) continue;
    const prior = latest.get(row.listing_id);
    if (!prior || compareVerification(row,prior) > 0 || (compareVerification(row,prior) === 0 && row.tier === 'withdrawn')) latest.set(row.listing_id,row);
  }
  return listings.flatMap(row => {
    const v = latest.get(row.id);
    if (v?.transaction_type === '단기임대' && !publishable(v)) return [];
    const status = listingStatus(v && {...v, closed_at:row.closed_at ?? v.closed_at},options);
    if (!status || status.completed) return [];
    const joined = withDisplay(row,v,status);
    const price = comparablePrice(joined);
    if ((options.type && transactionType(joined) !== options.type) || (options.district && joined.dong !== options.district) ||
        (options.tier && status.tier !== options.tier) || (options.confirmedOnly && !status.confirmed) ||
        (options.maxPrice != null && (price === null || price > options.maxPrice))) return [];
    return [joined];
  }).sort((a,b) => Number(a.status.needsReview) - Number(b.status.needsReview) ||
    Date.parse(b.status.verifiedAt) - Date.parse(a.status.verifiedAt) || a.id.localeCompare(b.id));
}
export function completedListings(verifications, options) {
  return verifications.flatMap(row => {
    const status = listingStatus(row, options);
    return status?.completed ? [{id:row.listing_id,status}] : [];
  });
}
export const isConfirmedListing = row => row?.legal ? Number.isFinite(Date.parse(row.last_confirmed_at)) : row?.status?.confirmed === true;
export async function loadDetail({fetchVerification, fetchListing}, id, options) {
  if (!isListingId(id)) return null;
  const verification = await fetchVerification(id);
  if (verification?.transaction_type === '단기임대' && !publishable(verification)) return null;
  const status = listingStatus(verification, options);
  if (!status) return null;
  if (status.completed) return {id,status};
  const row = await fetchListing(id);
  return row && row.closed_at == null ? withDisplay(row,verification,status) : null;
}
async function dataOf(request) {
  const {data,error} = await request;
  if (error) throw error;
  return data;
}
function verificationReader() {
  let fields = projection;
  return async read => {
    let {data,error} = await read(fields);
    if (fields === projection && ['42703','PGRST204'].includes(error?.code) && /\b(publication_stage|imported_field_provenance)\b/i.test(error.message ?? '')) {
      fields = JAMSILSARI_OFFICIAL_EVIDENCE_PROJECTION;
      ({data,error} = await read(fields));
    }
    if (fields !== JAMSILSARI_LEGACY_VERIFICATION_PROJECTION && ['42703','PGRST204'].includes(error?.code) && /\bofficial_field_evidence\b/i.test(error.message ?? '')) {
      fields = JAMSILSARI_LEGACY_VERIFICATION_PROJECTION;
      ({data,error} = await read(fields));
    }
    // The public view is intentionally absent in the frontend-only rollout.
    if (fields === projection && ['PGRST205','42P01'].includes(error?.code)) return null;
    if (error) throw error;
    return data;
  };
}
// Only the M1 active-view IDs are used. This client is anonymous even when the
// visitor has a member session; the legacy anon RLS excludes closed rows as well.
export function browseRepository(client) {
  return {
    async all() {
      const verificationData = verificationReader();
      const verifications = [], listings = [];
      let cursor;
      while (true) {
        const result = await verificationData(fields => {
          const query = client.from(source).select(fields).order('listing_id').limit(100);
          return cursor ? query.gt('listing_id',cursor) : query;
        });
        if (result === null) return {listings:[],verifications:[]};
        const page = result;
        if (!page.length) break;
        cursor = page.at(-1).listing_id;
        const eligible = page.filter(v => publishable(v) && listingStatus(v) && isListingId(v.listing_id));
        verifications.push(...eligible);
        const ids = eligible.map(v => v.listing_id);
        if (ids.length) listings.push(...((await dataOf(client.from('property_listings').select(safeFields).in('id',ids))) || []));
      }
      return {listings:await attachListingNumbers(client,listings),verifications};
    },
    async fetchVerification(id) {
      const row = await verificationReader()(fields => client.from(source).select(fields).eq('listing_id',id).maybeSingle());
      return publishable(row) ? row : null;
    },
    async fetchListing(id) {
      const row = await getPublicListingFromSupabase(client,safeFields,id);
      return row ? (await attachListingNumbers(client,[row]))[0] : null;
    },
  };
}
