/**
 * Backend Adapter - 백엔드 서비스 어댑터
 * 다양한 백엔드 프로바이더(Supabase, API, Mock)를 지원하여 데이터 작업을 추상화합니다.
 */

import { APP_CONFIG } from '../config/appConfig.js';
import { getSupabaseClient } from '../config/supabaseConfig.js';
import { PUBLIC_LISTING_SELECT_QUERY } from '../publicListingFields.mjs';
import { SAFE_CONTACT_PHONE } from '../utils/contactPhone.mjs';
import { mapListingPayloadToDatabase } from '../utils/adminListingPayload.mjs';
import { attachListingNumbers,findPublicListingNumbers } from '../utils/listingNumber.mjs';
import {
  assertSupabasePrivilegedProvider,
  getPublicListingFromSupabase,
  listPublicListingsFromSupabase
} from './publicListingRepository.mjs';
import {
  resolveLotteRealListingChannel,
  separateLotteRealListings, resolveLotteRealPublicPresentation
} from './listingSeparation.mjs';

// 리스팅 페이로드 스키마 정의
export const LISTING_PAYLOAD_SCHEMA = {
  title: '',
  description: '',
  price: null,
  currency: 'KRW',
  location: {
    address: '',
    city: '',
    district: '',
    latitude: null,
    longitude: null
  },
  propertyType: '',
  images: [],
  contact: {
    name: '',
    phone: SAFE_CONTACT_PHONE,
    email: ''
  },
  metadata: {
    source: 'web-form',
    submittedAt: null,
    userId: null
  }
};

function buildDefaultDashboardStats() {
  return {
    totalListings: 0,
    newListings7d: 0,
    totalInquiries: 0,
    unreadInquiries: 0
  };
}

/**
 * 새로운 부동산 리스팅을 생성합니다.
 * @param {Object} payload - 리스팅 데이터
 * @returns {Promise<Object>} 생성된 리스팅
 */
export async function createListing(payload) {
  const safePayload = {
    ...payload,
    contact: { ...(payload.contact || {}), phone: SAFE_CONTACT_PHONE }
  };
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return createListingSupabase(safePayload);
  if (provider === 'api') return createListingApi(safePayload);
  return createListingMock(safePayload);
}

/**
 * 이미지 파일을 스토리지에 업로드합니다.
 * @param {File} file - 업로드할 파일
 * @returns {Promise<string>} 업로드된 이미지 URL
 */
export async function uploadImage(file) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return uploadImageSupabase(file);
  if (provider === 'api') return uploadImageApi(file);
  return uploadImageMock(file);
}

/**
 * 공개 문의를 제출합니다.
 * @param {Object} payload - 문의 데이터
 * @returns {Promise<Object>} 제출 결과
 */
export async function createInquiry(payload) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return createInquirySupabase(payload);
  return createInquiryMock(payload);
}

/**
 * 공개 리스팅을 검색 및 페이징합니다.
 * @param {Object} options - 검색 옵션
 * @returns {Promise<Array>} 리스팅 목록
 */
export async function listListingsPublic({
  query = '',
  page = 1,
  pageSize = 12,
  propertyType = '',
  city = '',
  district = '',
  minPrice,
  maxPrice
} = {}) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') {
    return listListingsPublicSupabase({ query, page, pageSize, propertyType, city, district, minPrice, maxPrice });
  }
  return listListingsMock();
}

/**
 * 외부 피드(뉴스/정책 캐시)를 가져옵니다.
 * @param {Object} options - 피드 옵션
 * @returns {Promise<Array>} 피드 목록
 */
export async function listExternalFeeds({ source, limit = 10 } = {}) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return listExternalFeedsSupabase({ source, limit });
  return [];
}

/**
 * ID로 단일 리스팅을 가져옵니다.
 * @param {string} id - 리스팅 ID
 * @returns {Promise<Object|null>} 리스팅 객체 또는 null
 */
export async function getListingById(id) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return getListingByIdSupabase(id);
  return listListingsMock().find((l) => l.id === id) || null;
}

export async function getLotteRealListingChannel(id) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider !== 'supabase') return 'lotte';
  return resolveLotteRealListingChannel(getSupabaseClient(), id);
}

export const getLotteRealPublicPresentation = id => APP_CONFIG.BACKEND_PROVIDER === 'supabase'
  ? resolveLotteRealPublicPresentation(getSupabaseClient(),id) : Promise.resolve({channel:'lotte'});

/**
 * 대시보드 통계를 가져옵니다.
 * @returns {Promise<Object>} 통계 데이터
 */
export async function getDashboardStats() {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return getDashboardStatsSupabase();
  const mockListings = listListingsMock();
  return {
    ok: true,
    data: {
      totalListings: mockListings.length,
      newListings7d: 0,
      totalInquiries: 0,
      unreadInquiries: 0
    },
    error: null
  };
}

/**
 * Recent activities (listings + inquiries)
 */
export async function getRecentActivities(limit = 20) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return getRecentActivitiesSupabase(limit);
  return listListingsMock()
    .slice(0, limit)
    .map((l) => ({ type: 'listing', title: l.title, created_at: new Date().toISOString(), id: l.id }));
}

/**
 * Admin: list listings
 */
export async function listListingsAdmin({ page = 1, pageSize = 20, sort = 'created_at', direction = 'desc' } = {}) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return listListingsAdminSupabase({ page, pageSize, sort, direction });
  const mockData = listListingsMock();
  return { ok: true, data: mockData, meta: { page, pageSize, total: mockData.length }, error: null };
}

/**
 * Admin: update listing
 */
export async function updateListing(id, patch) {
  const safePatch = {
    ...patch,
    contact: { ...(patch.contact || {}), phone: SAFE_CONTACT_PHONE },
    contact_phone: SAFE_CONTACT_PHONE
  };
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return updateListingSupabase(id, safePatch);
  return { id, ...safePatch };
}

/**
 * Admin: mark a listing as re-confirmed available (sets last_verified_at = now()).
 */
export async function confirmListingAvailable(id) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  assertSupabasePrivilegedProvider(provider);
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.rpc('admin_confirm_listing_available', { listing_id: id });
  if (error) throw error;
  return data;
}

/**
 * Admin: mark a listing 거래 완료 (hidden from public reads, row kept) or reopen it.
 */
export async function setListingClosed(id, closed) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  assertSupabasePrivilegedProvider(provider);
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase.rpc('admin_set_listing_closed', { listing_id: id, closed: Boolean(closed) });
  if (error) throw error;
  return data;
}

/**
 * Admin: leased date ranges (starts_on..ends_on inclusive) that feed the public calendar.
 */
function privilegedSupabase() {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  assertSupabasePrivilegedProvider(provider);
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client unavailable');
  return supabase;
}

export async function listUnavailablePeriods(listingId) {
  const { data, error } = await privilegedSupabase()
    .from('listing_unavailable_periods')
    .select('id,listing_id,starts_on,ends_on')
    .eq('listing_id', listingId)
    .order('starts_on', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function addUnavailablePeriod(listingId, startsOn, endsOn) {
  const { error } = await privilegedSupabase()
    .from('listing_unavailable_periods')
    .insert({ listing_id: listingId, starts_on: startsOn, ends_on: endsOn });
  if (error) throw error;
}

export async function deleteUnavailablePeriod(id) {
  const { error } = await privilegedSupabase()
    .from('listing_unavailable_periods')
    .delete()
    .eq('id', id);
  if (error) throw error;
}


/**
 * Admin: list inquiries
 */
export async function listInquiriesAdmin({ page = 1, pageSize = 20, status, query } = {}) {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return listInquiriesAdminSupabase({ page, pageSize, status, query });
  return { ok: true, data: [], meta: { page, pageSize, total: 0 }, error: null };
}

/**
 * Admin: update inquiry status
 */
export async function updateInquiryStatus(id, status = 'read') {
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return updateInquiryStatusSupabase(id, status);
  return { id, status };
}

/**
 * Admin: list the append-only internal comments for one inquiry.
 */
export async function listInquiryCommentsAdmin(inquiryId) {
  if (!inquiryId) return { ok: false, data: [], error: 'Inquiry id is required' };
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return listInquiryCommentsAdminSupabase(inquiryId);
  return { ok: true, data: [], error: null };
}

/**
 * Admin: append one internal inquiry comment. Existing comments are immutable.
 */
export async function createInquiryCommentAdmin(inquiryId, body) {
  const normalizedBody = String(body || '').trim();
  if (!inquiryId) throw new Error('Inquiry id is required');
  if (!normalizedBody || normalizedBody.length > 1000) {
    throw new Error('Comment must be between 1 and 1000 characters');
  }
  const provider = (APP_CONFIG.BACKEND_PROVIDER || 'mock').toLowerCase();
  if (provider === 'supabase') return createInquiryCommentAdminSupabase(inquiryId, normalizedBody);
  return {
    id: `mock-inquiry-comment-${Date.now()}`,
    inquiry_id: inquiryId,
    body: normalizedBody,
    author_id: 'mock-admin',
    created_at: new Date().toISOString()
  };
}

function getApiBaseUrl() {
  const base = (APP_CONFIG.API_BASE_URL || '').trim();
  if (!base) return '';
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

async function createListingApi(payload) {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    console.warn('API base URL not configured, falling back to mock createListing.');
    return createListingMock(payload);
  }

  const response = await fetch(`${baseUrl}/listings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(`API createListing failed: ${response.status} ${message || response.statusText}`);
  }

  return response.json();
}

// The admin editor reserves one UUID per insert attempt. A lost response may
// be recovered by matching that UUID and the submitted public fields; never reinsert.
export async function createListingWithReadback(payload, id, {allowReadback = true} = {}) {
  const client = getSupabaseClient();
  if (!client || APP_CONFIG.BACKEND_PROVIDER !== 'supabase' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('매물 저장을 시작하지 못했습니다.');
  const body = {...mapListingPayloadToDatabase(payload), id, contact_phone: SAFE_CONTACT_PHONE};
  // A shared import UUID is not proof of ownership, even if every field matches.
  if (!allowReadback) {
    const {data,error} = await client.from('property_listings').insert([body]).select('id');
    if (error?.code === '23505') throw error;
    return !error && Array.isArray(data) && data.length === 1 && data[0].id === id ? id : null;
  }
  try {
    const {data,error} = await client.from('property_listings').insert([body]).select('id');
    if (!error && Array.isArray(data) && data.length === 1 && data[0].id === id) return id;
  } catch { /* Read only below. */ }
  try {
    const fields = ['id','title','description','price','deposit','monthly_rent','property_type','address','city','district','images'];
    const {data,error} = await client.from('property_listings').select(fields.join(',')).eq('id',id).maybeSingle();
    if (!error && data && fields.every(key => JSON.stringify(data[key] ?? null) === JSON.stringify(body[key] ?? null))) return id;
  } catch { /* The result remains unknown. */ }
  return null;
}

async function createListingSupabase(payload) {
  const supabase = getSupabaseClient();
  if (!supabase) {
    console.warn('Supabase client unavailable, falling back to mock createListing.');
    return createListingMock(payload);
  }

  const dbPayload = { ...mapListingPayloadToDatabase(payload), contact_phone: SAFE_CONTACT_PHONE };

  const { data, error } = await supabase
    .from('property_listings')
    .insert([dbPayload])
    .select(PUBLIC_LISTING_SELECT_QUERY);

  if (error) {
    console.error('Supabase Error:', error);
    throw error;
  }
  return data;
}

async function uploadImageApi(file) {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    console.warn('API base URL not configured, falling back to mock upload.');
    return uploadImageMock(file);
  }

  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: formData
  });

  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(`API uploadImage failed: ${response.status} ${message || response.statusText}`);
  }

  return response.json();
}

async function uploadImageSupabase(file) {
  const supabase = getSupabaseClient();
  if (!supabase) {
    console.warn('Supabase client unavailable, falling back to mock upload.');
    return uploadImageMock(file);
  }

  const fileExt = file.name.split('.').pop();
  const fileName = `${Math.random().toString(36).substring(2)}_${Date.now()}.${fileExt}`;
  const filePath = `${fileName}`;

  const { data, error } = await supabase.storage
    .from('property-images')
    .upload(filePath, file);

  if (error) throw error;

  const { data: { publicUrl } } = supabase.storage
    .from('property-images')
    .getPublicUrl(filePath);

  return { url: publicUrl };
}

async function createListingMock(payload) {
  console.log('[Mock Backend] createListing payload', payload);
  return { success: true, id: `mock-${Date.now()}` };
}

async function uploadImageMock(file) {
  const url = typeof URL !== 'undefined' && file ? URL.createObjectURL(file) : null;
  console.log('[Mock Backend] uploadImage stub', file?.name, url);
  return { url };
}

async function createInquirySupabase(payload) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Inquiry storage is unavailable');
  const { error } = await supabase
    .from('inquiries')
    .insert([{
      listing_id: payload.listingId || null,
      listing_title: payload.listingTitle || null,
      name: payload.name || '',
      phone: payload.phone || '',
      email: payload.email || '',
      message: payload.message || '',
      status: payload.status || 'unread',
      metadata: payload.metadata || null
    }]);
  if (error) throw error;
  return { success: true, persisted: true };
}

async function createInquiryMock(payload) {
  return { success: true, persisted: false, id: `mock-inquiry-${Date.now()}` };
}

async function listListingsPublicSupabase({ query, page, pageSize, propertyType, city, district, minPrice, maxPrice }) {
  const supabase = getSupabaseClient();
  const listingIds = (await findPublicListingNumbers(supabase,[query])).map(row => row.listing_id);
  const listings = await listPublicListingsFromSupabase(supabase, PUBLIC_LISTING_SELECT_QUERY, {
    query, page, pageSize, propertyType, city, district, minPrice, maxPrice, listingIds
  });
  const visible = (await separateLotteRealListings(supabase, listings, {showImported:true})).listings;
  return attachListingNumbers(supabase,visible);
}

async function getListingByIdSupabase(id) {
  const supabase = getSupabaseClient();
  const listing = await getPublicListingFromSupabase(supabase, PUBLIC_LISTING_SELECT_QUERY, id);
  return listing ? (await attachListingNumbers(supabase,[listing]))[0] : null;
}

async function getDashboardStatsSupabase() {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, data: buildDefaultDashboardStats(), error: 'Supabase client unavailable' };
  }

  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const queries = [
      supabase.from('property_listings').select('id', { count: 'exact', head: true }),
      supabase
        .from('property_listings')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', sevenDaysAgo),
      supabase.from('inquiries').select('*', { count: 'exact', head: true }),
      supabase.from('inquiries').select('*', { count: 'exact', head: true }).eq('status', 'unread')
    ];
    const results = await Promise.all(queries);
    const errors = results.map((r) => r.error).filter(Boolean);
    if (errors.length) {
      errors.forEach((err) => console.error('Supabase getDashboardStats error', err));
      return { ok: false, data: buildDefaultDashboardStats(), error: errors[0]?.message || 'Failed to load dashboard stats' };
    }

    const stats = {
      totalListings: results[0].count || 0,
      newListings7d: results[1].count || 0,
      totalInquiries: results[2].count || 0,
      unreadInquiries: results[3].count || 0
    };
    return { ok: true, data: stats, error: null };
  } catch (err) {
    console.error('Supabase getDashboardStats exception', err);
    return { ok: false, data: buildDefaultDashboardStats(), error: err.message || 'Unexpected dashboard stats error' };
  }
}

async function getRecentActivitiesSupabase(limit = 20) {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const { data: listings, error } = await supabase
    .from('property_listings')
    .select('id, title, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('Supabase getRecentActivities error', error);
    return [];
  }
  return (listings || []).map((l) => ({ type: 'listing', id: l.id, title: l.title, created_at: l.created_at }));
}

async function listListingsAdminSupabase({ page, pageSize, sort, direction }) {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: 'Supabase client unavailable' };
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  try {
    const { data, error, count } = await supabase
      .rpc('admin_list_property_listings', {}, { count: 'exact' })
      .order(sort, { ascending: direction === 'asc' })
      .range(from, to);
    if (error) {
      console.error('Supabase listListingsAdmin error', error);
      return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: error.message || 'Failed to load listings' };
    }
    return { ok: true, data: data || [], meta: { page, pageSize, total: typeof count === 'number' ? count : data?.length || 0 }, error: null };
  } catch (err) {
    console.error('Supabase listListingsAdmin exception', err);
    return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: err.message || 'Unexpected listings error' };
  }
}

async function updateListingSupabase(id, patch) {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const dbPatch = { ...mapListingPayloadToDatabase(patch), contact_phone: SAFE_CONTACT_PHONE };
  const { data, error } = await supabase
    .from('property_listings')
    .update(dbPatch)
    .eq('id', id)
    .select(PUBLIC_LISTING_SELECT_QUERY)
    .single();
  if (error) {
    console.error('Supabase updateListing error', error);
    throw error;
  }
  return data;
}


async function listInquiriesAdminSupabase({ page, pageSize, status, query }) {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: 'Supabase client unavailable' };
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  try {
    let req = supabase.from('inquiries').select('*', { count: 'exact' }).order('created_at', { ascending: false }).order('id').range(from, to);
    if (status) req = req.eq('status', status);
    if (query) {
      const q = `%${query}%`;
      req = req.or(`name.ilike.${q},email.ilike.${q},phone.ilike.${q},message.ilike.${q},listing_title.ilike.${q}`);
    }
    const { data, error, count } = await req;
    if (error) {
      console.error('Supabase listInquiriesAdmin error', error);
      return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: error.message || 'Failed to load inquiries' };
    }
    return { ok: true, data: data || [], meta: { page, pageSize, total: typeof count === 'number' ? count : data?.length || 0 }, error: null };
  } catch (err) {
    console.error('Supabase listInquiriesAdmin exception', err);
    return { ok: false, data: [], meta: { page, pageSize, total: 0 }, error: err.message || 'Unexpected inquiries error' };
  }
}

async function updateInquiryStatusSupabase(id, status) {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .rpc('admin_set_inquiry_status', { p_inquiry_id: id, p_status: status });
  if (error) {
    console.error('Supabase updateInquiryStatus error', error);
    throw error;
  }
  return data;
}

async function listInquiryCommentsAdminSupabase(inquiryId) {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, data: [], error: 'Supabase client unavailable' };
  const { data, error } = await supabase
    .from('inquiry_comments')
    .select('id,inquiry_id,body,author_id,created_at')
    .eq('inquiry_id', inquiryId)
    .order('created_at', { ascending: true });
  if (error) {
    console.error('Supabase listInquiryCommentsAdmin error', error);
    return { ok: false, data: [], error: error.message || 'Failed to load inquiry comments' };
  }
  return { ok: true, data: data || [], error: null };
}

async function createInquiryCommentAdminSupabase(inquiryId, normalizedBody) {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase client unavailable');
  const { data, error } = await supabase
    .from('inquiry_comments')
    .insert([{ inquiry_id: inquiryId, body: normalizedBody }])
    .select('id,inquiry_id,body,author_id,created_at')
    .single();
  if (error) {
    console.error('Supabase createInquiryCommentAdmin error', error);
    throw error;
  }
  return data;
}

function listListingsMock() {
  return [];
}

async function listExternalFeedsSupabase({ source, limit }) {
  const supabase = getSupabaseClient();
  if (!supabase) return [];
  let req = supabase
    .from('external_feeds')
    .select('*')
    .order('published_at', { ascending: false })
    .limit(limit || 10);
  if (source) req = req.eq('source', source);
  const { data, error } = await req;
  if (error) {
    console.error('Supabase listExternalFeeds error', error);
    return [];
  }
  return data || [];
}
