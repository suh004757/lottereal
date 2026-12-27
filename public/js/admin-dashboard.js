/**
 * Admin Dashboard - 관리자 대시보드
 * 매물 관리, 문의 관리, 통계 조회 기능을 제공하는 관리자 대시보드입니다.
 *
 * 주요 기능:
 * - 대시보드 통계 표시 (총 매물 수, 신규 매물, 문의 수)
 * - 매물 CRUD (생성, 조회, 수정, 삭제)
 * - 문의 관리 및 상태 변경
 * - 시장 글 관리 (목록, 수정, 삭제)
 * - 이미지 업로드 및 자동 리사이징 (최대 1920x1080, JPEG 85% 품질)
 * - 실시간 서비스 상태 모니터링
 *
 * @module admin-dashboard
 */

import {
  createListingWithReadback,
  uploadImage,
  updateListing,
  confirmListingAvailable,
  setListingClosed,
  getDashboardStats,
  listListingsAdmin,
  listInquiriesAdmin,
  updateInquiryStatus,
  listInquiryCommentsAdmin,
  createInquiryCommentAdmin
} from './services/backendAdapter.js';
import { getSupabaseClient } from './config/supabaseConfig.js';
import { SAFE_CONTACT_PHONE } from './utils/contactPhone.mjs';
import { summarizeInquiryMessage } from './utils/inquiryDisplay.mjs';
import { reportStaticHref } from './utils/reportUrls.mjs';
import { listReports } from './services/reportAdapter.js';
import { signOutAdmin, getCurrentSessionUser, refreshAdminSession } from './services/authService.js';
import { buildAdminListingPayload, mapListingPayloadToDatabase } from './utils/adminListingPayload.mjs';
import { mountAdminJointLedger } from './adminJointLedger.mjs';
import { mountAdminPortalPosting } from './adminPortalPosting.mjs';
import { createFormContextGeneration } from './utils/formContextGeneration.mjs';
import { bindAvailabilityPanel, openAvailabilityPanel } from './adminAvailability.js';
import { createAdminPlatformApi, linkListingRequest, mountAdminPlatform } from './adminPlatform.js';
import { mountAdminSeeks } from './adminSeeks.mjs';
import { loadAllSeekPages, prepareSeekListings } from './adminSeekMatch.mjs';
import { buildIntroCandidates, loadIntroPages } from './adminMatchIntro.mjs';
import { mountAdminMatchIntro } from './adminMatchIntroView.mjs';
import { mountListingSeekMatches } from './adminSeekMatchView.mjs';
import { loadComplexes } from '../jamsilsari/js/complexData.mjs';
import { loadAllListingPages, mountAdminToday } from './adminToday.mjs';
import { mountAdminOwnerCheck, ownerFreshness, ownerPriceFields } from './adminOwnerCheck.mjs';
import { mountAdminNav } from './adminNav.mjs';
import { mountMemberOffices } from './adminMemberOffices.mjs';
import { resolveLotteRealListingChannelState, resolveLotteRealListingChannelStates } from './services/listingSeparation.mjs';
import { DELETED_LISTINGS, LISTING_VISIBILITIES, filterAdminListings, formatAdminListingPrice, formatStoredManwon, listingVisibility, priceFieldVisibility } from './adminListingPresentation.mjs';
import { hasUnsavedListingChanges, listingFormSnapshot, validateListingFields } from './adminFormState.mjs';
import { mountListingPaste } from './adminListingPaste.mjs';
import { publicationFieldErrors, publicationPayload } from './adminPublicationForm.mjs';
import { canonicalListingValues, channelEligibility, latestPublication, publicationPriceValues, unlistReadbackStatus } from './unifiedListingEditor.mjs';
import { mountAdminHelp } from './adminHelp.mjs';
import { parseAdminDeepLink, rememberAdminDeepLink } from './adminDeepLinks.mjs';
import { mountListingSteps } from './adminListingSteps.mjs';
import { fetchPublicMemberListings } from '../jamsilsari/js/publicMemberListings.mjs';

let platformAdmin;
let memberOffices;
let platformApi;
let platformRequest = null;
let jointLedger;
let seekRequests;
let matchIntro;
let portalPosting;
let jointSource = null;

// ============================================
// DOM 요소 참조
// ============================================

const serviceStatusEl = document.querySelector('[data-service-status]');
let refreshToday;
let ownerCheck, editingOwnerAnswer;
let listingSteps;
const listingsTbody = document.querySelector('[data-admin-listings]');
const inquiriesTbody = document.querySelector('[data-admin-inquiries]');
const inquiryActionStatus = document.getElementById('inquiryActionStatus');
const reportsTbody = document.querySelector('[data-admin-reports]');
let navigation;

// Property modal / form
const propertyModal = document.getElementById('unifiedListingEditor');
const addPropertyBtn = document.getElementById('addPropertyBtn');
const closeModalBtn = document.getElementById('closeModal');
const cancelModalBtn = document.getElementById('cancelModal');
const modalOverlay = propertyModal?.querySelector('.admin-modal__overlay');
const propertyForm = document.getElementById('unifiedListingForm');
const transactionTypeSelect = document.querySelector('select[name="transactionType"]');
const depositField = document.getElementById('depositField');
const monthlyRentField = document.getElementById('monthlyRentField');
const propertyImagesInput = document.getElementById('propertyImages');
const imagePreviewContainer = document.getElementById('imagePreview');
const propertyFormMessage = document.getElementById('propertyFormMessage');
const listingSearch = document.getElementById('listingSearch');
const listingVisibilityFilter = document.getElementById('listingVisibilityFilter');
const listingAgeFilter = document.getElementById('listingAgeFilter');
const priceField = document.getElementById('priceField');

// Inquiry detail modal
const inquiryModal = document.getElementById('inquiryModal');
const closeInquiryModalBtn = document.getElementById('closeInquiryModal');
const closeInquiryModalFooterBtn = document.getElementById('closeInquiryModalFooter');
const inquiryOverlay = inquiryModal?.querySelector('.admin-modal__overlay');
const inquiryFields = {
  title: document.querySelector('[data-inquiry-title]'),
  name: document.querySelector('[data-inquiry-name]'),
  phone: document.querySelector('[data-inquiry-phone]'),
  email: document.querySelector('[data-inquiry-email]'),
  status: document.querySelector('[data-inquiry-status]'),
  created: document.querySelector('[data-inquiry-created]'),
  message: document.querySelector('[data-inquiry-message]')
};
const inquiryCommentsList = document.querySelector('[data-inquiry-comments]');
const inquiryCommentsStatus = document.querySelector('[data-inquiry-comments-status]');
const inquiryCommentForm = document.getElementById('inquiryCommentForm');
const inquiryCommentInput = inquiryCommentForm?.elements?.inquiryComment;
const inquiryCommentCount = document.querySelector('[data-inquiry-comment-count]');

// ============================================
// 전역 상태 변수
// ============================================

/** @type {Array} 업로드된 이미지 배열 (미리보기 포함) */
let uploadedImages = [];

/** @type {Array<string>} 기존 이미지 URL 배열 (수정 시 사용) */
let existingImages = [];

/** @type {string|null} 현재 편집 중인 매물 ID */
let editingId = null;

/** @type {Object} 인증 객체 */
let currentAdmin = null;
let activeInquiryId = null;
let inquiryCommentLoadGeneration = 0;
let inquiryCommentSubmitGeneration = 0;
let inquiryCommentSubmitting = false;
let inquiryModalReturnFocus = null;
let inquiryStatusUpdateInFlight = false;
let propertyImageGeneration = 0;
let propertyImagesPending = false;
let propertyModalReturnFocus = null;
const propertyFormContext = createFormContextGeneration();
let cachedAdminListings = null;
let eligibleListingFilter = false;
let listingsLoadPromise = null;
let listingsLoadGeneration = 0;
let initialPropertyFormSnapshot = '';
let editingPublication = null;
let editingChannel = '';
let editingHistoryLoaded = false;
let publicationRetry = null;
let unlistRetry = null;
let inquiryStatusFilter = '';
let targetInquiryId = '';
let targetWithdrawalId = '';

// ============================================
// 초기화
// ============================================

/**
 * DOM이 로드되면 초기화를 실행합니다.
 * 모든 이벤트 리스너를 바인딩하고 초기 데이터를 로드합니다.
 */
document.addEventListener('DOMContentLoaded', () => {
  initAdminDashboard();
});

async function initAdminDashboard() {
  try {
    await refreshAdminSession();
    currentAdmin = await getCurrentSessionUser();
    if (!currentAdmin || currentAdmin.app_metadata?.role !== 'admin') {
      if (currentAdmin) await signOutAdmin();
      redirectToLogin();
      return;
    }
    setAdminIdentity(currentAdmin);
    platformApi = createAdminPlatformApi(getSupabaseClient(), requirePlatformAdmin);
    seekRequests = mountAdminSeeks(document.querySelector('[data-admin-seeks]'),platformApi,{
      loadListings:loadSeekListings,loadFacts:loadSeekListingFacts,onChanged:() => refreshToday?.('seeks'),
    });
    matchIntro = mountAdminMatchIntro(document.querySelector('[data-admin-match-intro]'),platformApi,{
      load:() => loadMatchIntro(true),
      async loadPhone(id) {
        const rows = await platformApi.list(client => client.rpc('pf_admin_list_seeks',{p_status:null,p_offset:0,p_id:id}).select('phone,status'));
        return rows[0]?.status !== 'done' ? rows[0]?.phone : null;
      },
      onChanged:() => refreshToday?.('seeks'),
    });
    platformAdmin = mountAdminPlatform({
      api: platformApi,
      openRequest: openPlatformRequest,
      onListingPublicationChange: () => loadListingsAdmin(true),
    });
    memberOffices = mountMemberOffices({ client: getSupabaseClient(), requireAdmin: requirePlatformAdmin });
    navigation = mountAdminNav(document.querySelector('[data-admin-navigation]'), {dashboard:true,onLogout:logout});
    jointLedger = mountAdminJointLedger({
      root: document.getElementById('joint-listings-section'), client: getSupabaseClient(),
      onPrefill: row => openModal(null, 'lotte', row),
      async onOpenListing(id, row) {
        try {
          const item = (await getAdminListings(true)).find(entry => entry.id === id);
          if (!item) throw new Error();
          if (location.hash === '#joint-listings') await openModal(item, 'lotte', row);
        } catch { window.alert('연결된 매물을 불러오지 못했습니다. 우리 매물 목록을 확인해 주세요.'); }
      },
    });
    mountAdminHelp({root: document, firstVisit: true});
    portalPosting = mountAdminPortalPosting({
      rpc: platformApi.rpc,
      findListing: id => cachedAdminListings?.find(row => row.id === id),
      onChanged: () => refreshToday?.('portal'),
      async loadDetails(id) {
        const [jointRows, verification] = await Promise.all([
          platformApi.rpc('pf_admin_joint_list'),
          platformApi.rpc('admin_list_listing_verifications', {listing_id:id}).catch(() => []),
        ]);
        if (!Array.isArray(jointRows)) throw new Error('Unknown joint listing status');
        return {joint:jointRows.find(row => row.listing_id === id),terms:latestPublication(verification,id)?.legal_display || {}};
      },
    });

    ownerCheck = mountAdminOwnerCheck({rpc:platformApi.rpc, onChanged:() => {
      refreshToday?.('owners');
      return loadListingsAdmin(true);
    }, async editPrice(task, close) {
      const item = (await getAdminListings(true)).find(row => row.id === task.listing_id);
      if (!item || item.closed_at || item.admin_deleted_at || !['롯데부동산','잠실살이'].includes(item.visibility)) return false;
      close();
      history.pushState(null,'','#properties');
      activateSection('properties');
      await openModal(item, '', null, task);
      return true;
    }});
    refreshToday = mountAdminToday(document.querySelector('[data-admin-today]'), {
      api:platformApi,
      stats:loadStats,
      listings:loadTodayListings,
      ownerChecks:async () => (await ownerCheck.load())?.tasks || [],
      onOwnerChecks:ownerCheck.openTasks,
      siteCounts:loadTodaySiteCounts,
      jointReviews: () => platformApi.rpc('pf_admin_joint_list'),
      onJointReview: () => jointLedger.showReviews?.(),
      portalReminders: () => portalPosting.list(),
      onPortalReminder: state => portalPosting.openReminders(state),
      seekMatches: async () => {
        const {pending} = await loadMatchIntro();
        return new Set(pending.map(candidate => candidate.seek.id)).size;
      },
      onListingFilter(filter) {
        listingSearch.value = '';
        eligibleListingFilter = filter.eligibleOnly === true;
        listingVisibilityFilter.value = filter.visibility || '';
        listingAgeFilter.value = filter.ageDays ? String(filter.ageDays) : '';
        loadListingsAdmin();
      },
      onInquiryFilter(status) {
        inquiryStatusFilter = status;
        loadInquiriesAdmin();
      },
      onTaskCount: (key, count) => navigation.setPendingCount(key, count),
    });
    refreshToday();
    bindNav();
    bindModal();
    bindPropertyForm();
    bindUnifiedListingEditor();
    syncListingVisibilityFilter();
    listingSearch?.addEventListener('input', () => loadListingsAdmin());
    listingVisibilityFilter?.addEventListener('change', () => {
      eligibleListingFilter = false;
      if (listingVisibilityFilter.value === DELETED_LISTINGS) listingAgeFilter.value = '';
      loadListingsAdmin();
    });
    listingAgeFilter?.addEventListener('change', () => loadListingsAdmin());
    bindInquiryModal();
    bindAvailabilityPanel();
    loadListingsAdmin();
    loadInquiriesAdmin();
    loadReportsAdmin();
  } catch (err) {
    console.error('[Admin] Failed to initialize dashboard:', err);
    redirectToLogin();
  }
}

function redirectToLogin() {
  rememberAdminDeepLink();
  window.location.href = './login.html';
}

function setAdminIdentity(user) {
  const userNameEl = document.getElementById('userName');
  if (!userNameEl) return;
  userNameEl.textContent = user?.email || user?.user_metadata?.name || 'Admin';
}

function setTableMessage(tbody, colspan, message) {
  if (!tbody) return;
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = colspan;
  cell.textContent = String(message || '');
  row.appendChild(cell);
  tbody.replaceChildren(row);
}

function setInquiryActionStatus(message = '', status = 'info') {
  if (!inquiryActionStatus) return;
  inquiryActionStatus.textContent = message;
  inquiryActionStatus.dataset.status = status;
  inquiryActionStatus.hidden = !message;
  inquiryActionStatus.style.display = message ? 'block' : 'none';
}

function setInquiryStatusButtonsDisabled(disabled) {
  inquiriesTbody?.querySelectorAll('[data-inquiry]').forEach((button) => {
    button.disabled = disabled;
  });
}

function labelTableCells(tbody, row) {
  const headers = tbody.closest('table').tHead.rows[0].cells;
  [...row.cells].forEach((cell, index) => { cell.dataset.label = headers[index]?.textContent.trim() || ''; });
}

function appendTextCell(row, value, childTag = '') {
  const cell = document.createElement('td');
  if (childTag) {
    const child = document.createElement(childTag);
    child.textContent = String(value ?? '');
    cell.appendChild(child);
  } else {
    cell.textContent = String(value ?? '');
  }
  row.appendChild(cell);
  return cell;
}

function createAdminButton(label, className, dataset = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  Object.entries(dataset).forEach(([key, value]) => {
    button.dataset[key] = String(value ?? '');
  });
  return button;
}

function createStatusBadge(status, publishedLabels = false) {
  const normalized = String(status || '').toLowerCase();
  const active = publishedLabels ? normalized === 'published' : normalized === 'read';
  const badge = document.createElement('span');
  badge.className = active ? 'admin-status-badge' : 'admin-status-badge pending';
  badge.textContent = publishedLabels
    ? (active ? '발행됨' : '초안')
    : (active ? '읽음' : '미확인');
  return badge;
}

// ============================================
// 네비게이션 관련
// ============================================

/**
 * 대시보드 네비게이션 탭을 바인딩합니다.
 * 탭 클릭 시 해당 섹션을 활성화합니다.
 */
function activateSection(section) {
  const navItems = document.querySelectorAll('.admin-nav__item');
  const sections = document.querySelectorAll('.admin-section');
  const target = document.getElementById(`${section}-section`);
  if (!target || !target.classList.contains('admin-section')) return false;
  navItems.forEach((item) => item.classList.toggle('active',item.dataset.section === section));
  sections.forEach((item) => item.classList.remove('active'));

  navigation.select(section);
  target.classList.add('active');
  if (section !== 'pf-requests' && platformRequest) closeModal();
  if (section === 'dashboard') refreshToday?.();
  if (section === 'joint-listings') jointLedger?.load();
  if (section === 'seek-requests') seekRequests?.activate(parseAdminDeepLink(location.hash)?.id);
  if (section === 'match-intros') matchIntro?.activate();
  else matchIntro?.clear();
  if (!['pf-intake','pf-contracts'].includes(section)) platformAdmin?.activate(section);
  memberOffices?.activate(section);
  return true;
}

function activateSectionFromHash() {
  const deepLink = parseAdminDeepLink(window.location.hash);
  if (deepLink) {
    targetInquiryId = deepLink.kind === 'site-inquiry' ? deepLink.id : '';
    targetWithdrawalId = deepLink.kind === 'member-withdrawal' ? deepLink.id : '';
    if (deepLink.kind === 'listing-request') platformAdmin?.selectRequest(deepLink.id);
    activateSection(deepLink.section);
    if (deepLink.section === 'inquiries') loadInquiriesAdmin();
    if (deepLink.section === 'member-withdrawals') loadMemberWithdrawals();
    return;
  }
  const requestedHash = window.location.hash.replace(/^#/, '') || 'dashboard';
  const requested = requestedHash === 'pf-listings' ? 'properties' : requestedHash;
  if (requestedHash === 'pf-listings') window.history.replaceState(null, '', '#properties');
  const notice = document.querySelector('[data-legacy-section-notice]');
  notice.hidden = true;
  if (!activateSection(requested)) {
    activateSection('dashboard');
    notice.hidden = false;
  }
}

function bindNav() {
  const navItems = document.querySelectorAll('.admin-nav__item');
  navItems.forEach((item) => {
    item.addEventListener('click', (event) => {
      const section = item.getAttribute('data-section');
      if (!section) return;
      event.preventDefault();
      if (section === 'inquiries' && inquiryStatusFilter) showAllInquiries();
      if (window.location.hash === `#${section}`) {
        activateSection(section);
      } else {
        window.location.hash = section;
      }
    });
  });
  document.querySelector('[data-show-all-inquiries]')?.addEventListener('click', showAllInquiries);
  window.addEventListener('hashchange', activateSectionFromHash);
  if (window.location.hash === '#properties') activateSection('properties');
  else activateSectionFromHash();
}

// ============================================
// 서비스 상태 관련
// ============================================

// 오늘 할 일에 필요한 새 문의 수만 읽는다.
async function loadStats() {
  try {
    const response = await getDashboardStats();
    if (!response?.ok) throw new Error('Unavailable');
    const stats = response.data;
    serviceStatusEl.textContent = '';
    return stats.unreadInquiries;
  } catch {
    serviceStatusEl.textContent = '';
    throw new Error('Unavailable');
  }
}

/**
 * 관리자 매물 리스트를 로드하고 테이블에 표시합니다.
 * 수정/삭제 버튼 이벤트도 함께 바인딩합니다.
 *
 * @async
 * @throws {Error} 매물 로드 실패 시
 */
function syncListingVisibilityFilter(canDelete = false) {
  if (!listingVisibilityFilter) return;
  const selected = listingVisibilityFilter.value;
  const filters = canDelete ? [...LISTING_VISIBILITIES, DELETED_LISTINGS] : LISTING_VISIBILITIES;
  if (listingVisibilityFilter.options.length !== filters.length + 1) {
    listingVisibilityFilter.replaceChildren(new Option('전체',''),...filters.map(value => new Option(value,value)));
  }
  listingVisibilityFilter.value = filters.includes(selected) ? selected : '';
}

async function getAdminListings(force = false) {
  if (!force && listingsLoadPromise) return listingsLoadPromise;
  if (!force && cachedAdminListings) return cachedAdminListings;
  if (force) cachedAdminListings = null;
  const generation = ++listingsLoadGeneration;
  const request = (async () => {
    const [rows,ownerState] = await Promise.all([loadAllListingPages(listListingsAdmin, 1000),ownerCheck?.load().catch(() => null)]);
    const states = await resolveLotteRealListingChannelStates(getSupabaseClient(), rows);
    const ownerRows = new Map(ownerState?.listings.map(row => [row.listing_id,row]));
    const decorated = rows.map((item,index) => ({...ownerFreshness(item,ownerRows.get(item.id)),visibility:listingVisibility(item,states[index]),ownerCheckState:ownerState ? ownerRows.get(item.id) || {} : null}));
    if (generation === listingsLoadGeneration) cachedAdminListings = decorated;
    return generation === listingsLoadGeneration ? decorated : (listingsLoadPromise || cachedAdminListings || decorated);
  })();
  listingsLoadPromise = request;
  try { return await request; }
  catch (error) {
    if (generation !== listingsLoadGeneration) return listingsLoadPromise || cachedAdminListings || [];
    throw error;
  } finally { if (listingsLoadPromise === request) listingsLoadPromise = null; }
}

async function loadTodayListings() {
  return getAdminListings(true);
}

async function loadSeekListings() {
  const [rows,{complexes}] = await Promise.all([getAdminListings(),loadComplexes()]);
  return prepareSeekListings(rows,complexes);
}

async function loadMatchIntro(force = false) {
  const [requests,states] = await Promise.all(['requests','states'].map(kind => loadIntroPages(platformApi,kind)));
  const [rows,{complexes},seeks] = await Promise.all([getAdminListings(force),loadComplexes(),loadSeekCandidates(null)]);
  return buildIntroCandidates({listings:prepareSeekListings(rows,complexes),complexes,seeks,states,requests});
}

function loadSeekCandidates(status, phones = false) {
  // Only the inverse view needs phone numbers. Neither bulk read needs names.
  const columns = 'id,status,transaction_type,places,budget_manwon,monthly_rent_manwon,rooms,move_in,needs';
  return loadAllSeekPages(args => platformApi.list(client => client.rpc('pf_admin_list_seeks',args)
    .select(phones ? `${columns},phone` : columns)),status);
}

async function loadSeekListingFacts(id) {
  const rows = await platformApi.rpc('admin_list_listing_verifications',{listing_id:id});
  return latestPublication(rows,id)?.legal_display ?? {};
}

async function loadTodaySiteCounts() {
  const [own, partners] = await Promise.allSettled([getAdminListings(),fetchPublicMemberListings(getSupabaseClient())]);
  if (own.status !== 'fulfilled' || own.value.some(row => row.visibility === '불러오지 못함')) return {};
  return {
    lotte: own.value.filter(row => row.visibility === '롯데부동산').length,
    jamsilsari: partners.status === 'fulfilled' ? own.value.filter(row => row.visibility === '잠실살이').length + partners.value.length : null,
  };
}

function listingRemovalButton(item, status) {
  const removing = !item.admin_deleted_at;
  const button = createAdminButton(removing ? '삭제' : '복구', 'admin-btn admin-btn--ghost');
  button.addEventListener('click', async () => {
    const question = removing
      ? '두 사이트와 기본 목록에서 숨깁니다. 삭제한 매물에서 다시 복구할 수 있습니다. 삭제할까요?'
      : '삭제하기 전 상태로 돌아갑니다. 당시 공개된 매물은 다시 보일 수 있습니다. 복구할까요?';
    if (!window.confirm(question)) return;
    button.disabled = true;
    try { await platformApi.rpc('admin_set_listing_deleted',{p_listing_id:item.id,p_deleted:removing}); }
    catch { /* Read current state instead of repeating an uncertain write. */ }
    if (!await loadListingsAdmin(true)) return;
    const row = cachedAdminListings?.find(row => row.id === item.id);
    const verified = row && Object.hasOwn(row,'admin_deleted_at') && Boolean(row.admin_deleted_at) === removing;
    status.textContent = verified ? (removing ? '삭제했습니다. 삭제한 매물에서 복구할 수 있습니다.' : '복구했습니다. 전체 목록에서 확인할 수 있습니다.')
      : '변경을 확인하지 못했습니다. 목록에서 현재 상태를 확인해 주세요.';
    status.focus();
  });
  return button;
}

async function loadListingsAdmin(force = false) {
  if (!listingsTbody) return;
  const status = document.querySelector('[data-listing-list-status]');
  if (force || !cachedAdminListings) {
    listingsTbody.replaceChildren();
    status.textContent = '불러오는 중...';
  }
  const request = getAdminListings(force);
  const generation = listingsLoadGeneration;
  try {
    const decorated = await request;
    if (generation !== listingsLoadGeneration) return;
    const items = decorated;
    syncListingVisibilityFilter(items.some(item => Object.hasOwn(item,'admin_deleted_at')));
    listingAgeFilter.disabled = listingVisibilityFilter.value === DELETED_LISTINGS;
    if (items.length === 0) {
      listingsTbody.replaceChildren();
      status.textContent = '아직 올린 매물이 없습니다.';
      return true;
    }
    const shown = filterAdminListings(decorated, {query:listingSearch?.value,visibility:listingVisibilityFilter?.value,ageDays:listingAgeFilter?.value,eligibleOnly:eligibleListingFilter});
    if (!shown.length) {
      listingsTbody.replaceChildren();
      status.textContent = listingVisibilityFilter.value === DELETED_LISTINGS && !listingSearch.value ? '삭제한 매물이 없습니다.' : '검색 결과가 없습니다.';
      return true;
    }
    status.textContent = `${shown.length}건`;
    listingsTbody.replaceChildren();
    const stale = new Set(filterAdminListings(shown,{ageDays:30}));
    shown.forEach((item) => {
      const card = document.createElement('li');
      const detail = document.createElement('div');
      const text = (tag, value, className = '') => Object.assign(document.createElement(tag),{textContent:value,className});
      detail.append(
        text('span',item.visibility,'admin-listing-site'),
        text('h2',item.title || '이름 없는 매물'),
        text('strong',formatAdminListingPrice(item)),
        text('p',item.address || '주소 없음'),
        text('p',item.last_verified_at ? `마지막 확인: ${formatKstDate(item.last_verified_at)}${item.ownerFreshness ? ' (집주인 답변)' : ''}` : '아직 확인 안 함'),
      );
      const actions = document.createElement('div');
      actions.className = 'admin-listing-actions';
      if (item.admin_deleted_at) {
        actions.append(listingRemovalButton(item,status));
        card.append(detail,actions);
        listingsTbody.append(card);
        return;
      }
      const edit = createAdminButton('수정','admin-btn admin-btn--ghost',{edit:item.id});
      const more = document.createElement('details');
      more.append(text('summary','더보기'));
      if (stale.has(item)) {
        actions.append(createAdminButton('아직 있음','admin-primary',{confirm:item.id}));
        more.append(edit);
      } else actions.append(edit);
      if (item.ownerCheckState && ['롯데부동산','잠실살이'].includes(item.visibility)) {
        (stale.has(item) ? actions : more).append(ownerCheck.linkButton(item,item.ownerCheckState));
      }
      more.append(createAdminButton('입주 일정','admin-btn admin-btn--ghost',{schedule:item.id}));
      const portalButton = createAdminButton('다른 곳에도 올리기','admin-btn admin-btn--ghost');
      portalButton.addEventListener('click', () => portalPosting.open(item));
      more.append(portalButton);
      const seekMatch = mountListingSeekMatches(item,{
        async load() {
          const {complexes} = await loadComplexes();
          const listing = prepareSeekListings([item],complexes)[0];
          return {listing,seeks:listing ? await loadSeekCandidates(null,true) : []};
        },
        loadFacts: loadSeekListingFacts,
        async markContacted(id) {
          await platformApi.rpc('pf_admin_update_seek',{p_id:id,p_action:'contacted'});
          refreshToday?.('seeks');
        },
      });
      more.append(seekMatch.trigger);
      more.addEventListener('toggle',() => {if (!more.open) seekMatch.close();});
      more.append(createAdminButton(item.closed_at ? '다시 공개' : '거래 완료','admin-btn admin-btn--ghost',{close:item.id,closed:Boolean(item.closed_at)}));
      if (item.visibility === '잠실살이') {
        const unlist = createAdminButton('잠실살이에서 내리기','admin-btn admin-btn--ghost');
        unlist.addEventListener('click',async () => {
          if (!window.confirm('잠실살이에서 내리면 롯데부동산 목록에 다시 보입니다. 내릴까요?')) return;
          unlist.disabled = true;
          try {
            await platformApi.rpc('admin_unlist_from_platform',{listing_id:item.id,reason:'게시할 곳 변경'});
            await loadListingsAdmin(true);
          } catch {
            await loadListingsAdmin(true);
            status.textContent = '잠실살이에서 내렸는지 확인하지 못했습니다. 목록에서 보이는 곳을 확인해 주세요.';
          }
        });
        more.append(unlist);
      }
      if (Object.hasOwn(item,'admin_deleted_at')) more.append(listingRemovalButton(item,status));
      actions.append(more);
      card.append(detail,actions,seekMatch.panel);
      listingsTbody.append(card);
    });

    // Re-confirming keeps the public page out of the "거래 가능 여부 확인 필요" state for 30 days
    listingsTbody.querySelectorAll('[data-confirm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await refreshAdminSession();
          await confirmListingAvailable(btn.getAttribute('data-confirm'));
          loadListingsAdmin(true);
        } catch (err) {
          console.error('거래 가능 확인 실패', err);
          btn.disabled = false;
          btn.textContent = '확인 실패 · 다시 시도';
        }
      });
    });

    // 거래 완료 hides the listing from public pages without deleting it; 다시 공개 undoes it
    listingsTbody.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = shown.find(row => String(row.id) === btn.getAttribute('data-close'));
        const closing = btn.dataset.closed !== 'true';
        if (closing && !window.confirm(`「${item?.title || '이 매물'}」을 거래 완료로 바꾸면 롯데부동산과 잠실살이에서 모두 내립니다. 거래 완료로 바꿀까요?`)) return;
        btn.disabled = true;
        try {
          await refreshAdminSession();
          await setListingClosed(btn.getAttribute('data-close'), btn.dataset.closed !== 'true');
          loadListingsAdmin(true);
        } catch (err) {
          console.error('거래 상태 변경 실패', err);
          btn.disabled = false;
          btn.textContent = '변경 실패 · 다시 시도';
        }
      });
    });

    listingsTbody.querySelectorAll('[data-publish-listing]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = shown.find(row => String(row.id) === btn.dataset.publishListing);
        if (item) openModal(item, 'jamsilsari');
      });
    });

    listingsTbody.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit');
        const item = shown.find((d) => `${d.id}` === `${id}`);
        if (item) openModal(item);
      });
    });

    listingsTbody.querySelectorAll('[data-schedule]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = shown.find((d) => `${d.id}` === btn.getAttribute('data-schedule'));
        if (item) openAvailabilityPanel(item);
      });
    });


    return true;
  } catch (err) {
    console.error('\uB9E4\uBB3C \uAD00\uB9AC \uB85C\uB4DC \uC2E4\uD328', err);
    if (generation !== listingsLoadGeneration) return;
    cachedAdminListings = null;
    listingsTbody.replaceChildren();
    status.textContent = '매물을 불러오지 못했습니다. 이전 목록은 표시하지 않습니다.';
    const retry = createAdminButton('다시 불러오기', 'admin-btn admin-btn--ghost');
    retry.addEventListener('click', () => loadListingsAdmin(true));
    status.append(document.createElement('br'), retry);
    return false;
  }
}// ============================================
// 문의 관리
// ============================================

/**
 * 관리자 문의 리스트를 로드하고 테이블에 표시합니다.
 * 상태 변경, 공유 버튼 이벤트도 함께 바인딩합니다.
 *
 * @async
 * @throws {Error} 문의 로드 실패 시
 */
function showAllInquiries() {
  inquiryStatusFilter = '';
  loadInquiriesAdmin();
}

async function loadInquiriesAdmin() {
  if (!inquiriesTbody) return;
  const filterNote = document.querySelector('[data-inquiry-filter]');
  if (filterNote) filterNote.hidden = !inquiryStatusFilter;
  setTableMessage(inquiriesTbody, 8, '불러오는 중...');
  try {
    const response = await listInquiriesAdmin({ page: 1, pageSize: 50 });
    let inquiries = (response?.data || []).filter(inquiry => !inquiryStatusFilter || inquiry.status === inquiryStatusFilter);
    if (targetInquiryId && !inquiries.some(inquiry => `${inquiry.id}`.toLowerCase() === targetInquiryId)) {
      const { data } = await getSupabaseClient().from('inquiries').select('*').eq('id', targetInquiryId).maybeSingle();
      if (data) inquiries = [data, ...inquiries];
    }
    if (!response?.ok) {
      setTableMessage(inquiriesTbody, 8, `문의 불러오기 실패: ${response?.error || '알 수 없는 오류'}`);
      return;
    }
    if (inquiries.length === 0) {
      setTableMessage(inquiriesTbody, 8, inquiryStatusFilter ? '새 문의가 없습니다.' : '문의가 없습니다.');
      if (targetInquiryId) {
        setInquiryActionStatus('연결된 문의를 찾지 못했습니다. 전체 문의에서 확인해 주세요.', 'error');
        targetInquiryId = '';
      }
      return;
    }
    inquiriesTbody.replaceChildren();
    inquiries.forEach((inq, idx) => {
      const tr = document.createElement('tr');
      if ((inq.status || '').toLowerCase() === 'unread') {
        tr.classList.add('admin-inquiry--unread');
      }
      appendTextCell(tr, idx + 1);
      appendTextCell(tr, inq.listing_title || '');
      appendTextCell(tr, inq.name || '');
      appendTextCell(tr, inq.phone || '');
      const messageCell = document.createElement('td');
      const preview = document.createElement('p');
      preview.className = 'admin-inquiry-table__message-preview';
      preview.textContent = summarizeInquiryMessage(inq.message);
      messageCell.appendChild(preview);
      tr.appendChild(messageCell);
      const statusCell = document.createElement('td');
      statusCell.appendChild(createStatusBadge(inq.status));
      tr.appendChild(statusCell);
      appendTextCell(tr, formatKst(inq.created_at) || '');
      const actionCell = document.createElement('td');
      const actions = document.createElement('div');
      actions.className = 'admin-table-actions';
      const nextStatus = inq.status === 'read' ? 'unread' : 'read';
      const statusButton = createAdminButton(
        inq.status === 'read' ? '안읽음으로' : '읽음으로',
        'admin-btn admin-btn--ghost',
        { inquiry: inq.id, status: nextStatus }
      );
      const shareButton = createAdminButton('공유', 'admin-btn admin-btn--ghost', { shareInquiry: inq.id });
      actions.append(statusButton, shareButton);
      actionCell.appendChild(actions);
      tr.appendChild(actionCell);
      tr.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        openInquiryModal(inq);
      });
      labelTableCells(inquiriesTbody, tr);
      inquiriesTbody.appendChild(tr);
    });
    inquiriesTbody.querySelectorAll('[data-inquiry]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (inquiryStatusUpdateInFlight) return;
        const id = btn.getAttribute('data-inquiry');
        const nextStatus = btn.getAttribute('data-status');
        inquiryStatusUpdateInFlight = true;
        setInquiryStatusButtonsDisabled(true);
        setInquiryActionStatus('문의 상태를 변경하는 중입니다.', 'info');
        try {
          await refreshAdminSession();
          const updated = await updateInquiryStatus(id, nextStatus);
          if (!updated) throw new Error('Inquiry status update returned no row');
          setInquiryActionStatus('문의 상태를 변경했습니다.', 'success');
          await Promise.all([loadInquiriesAdmin()]);
        } catch (error) {
          console.error('[Admin] Inquiry status update failed:', error);
          setInquiryActionStatus('문의 상태를 변경하지 못했습니다. 다시 로그인한 뒤 재시도해 주세요.', 'error');
        } finally {
          inquiryStatusUpdateInFlight = false;
          setInquiryStatusButtonsDisabled(false);
        }
      });
    });
    inquiriesTbody.querySelectorAll('[data-share-inquiry]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-share-inquiry');
        const inq = inquiries.find((x) => `${x.id}` === `${id}`);
        if (!inq) return;
        const text = [
          `Listing: ${inq.listing_title || '-'}`,
          `Name: ${inq.name || '-'}`,
          `Phone: ${inq.phone || '-'}`,
          `Email: ${inq.email || '-'}`,
          `Message: ${inq.message || '-'}`,
          `Created: ${formatKst(inq.created_at) || '-'}`
        ].join('\n');
        try {
          if (navigator?.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            alert('\uBB38\uC758 \uB0B4\uC6A9\uC744 \uD074\uB9BD\uBCF4\uB4DC\uC5D0 \uBCF5\uC0AC\uD588\uC2B5\uB2C8\uB2E4.');
          } else {
            prompt('\uC544\uB798 \uB0B4\uC6A9\uC744 \uBCF5\uC0AC\uD558\uC138\uC694:', text);
          }
        } catch (err) {
          console.error('\uD074\uB9BD\uBCF4\uB4DC \uBCF5\uC0AC \uC2E4\uD328', err);
          prompt('\uC544\uB798 \uB0B4\uC6A9\uC744 \uBCF5\uC0AC\uD558\uC138\uC694:', text);
        }
      });
    });
    if (targetInquiryId) {
      const selected = inquiries.find(inquiry => `${inquiry.id}`.toLowerCase() === targetInquiryId);
      if (selected) openInquiryModal(selected);
      else setInquiryActionStatus('연결된 문의를 찾지 못했습니다. 전체 문의에서 확인해 주세요.', 'error');
      targetInquiryId = '';
    }
  } catch (err) {
    console.error('\uBB38\uC758 \uAD00\uB9AC \uB85C\uB4DC \uC2E4\uD328', err);
    setTableMessage(inquiriesTbody, 8, '문의 불러오기 실패했습니다.');
  }
}

async function loadMemberWithdrawals() {
  const root = document.querySelector('[data-member-withdrawals]');
  if (!root) return;
  root.setAttribute('aria-busy', 'true');
  root.textContent = '불러오는 중...';
  try {
    let query = getSupabaseClient().from('pf_members')
      .select('user_id,deletion_requested_at')
      .not('deletion_requested_at', 'is', null)
      .order('deletion_requested_at', { ascending: true })
      .limit(100);
    if (targetWithdrawalId) query = query.eq('user_id', targetWithdrawalId);
    const { data, error } = await query;
    if (error) throw error;
    root.replaceChildren();
    for (const member of data || []) {
      const card = document.createElement('article');
      card.className = 'pf-ledger-row';
      card.dataset.withdrawalId = member.user_id;
      card.tabIndex = -1;
      const heading = document.createElement('h2');
      heading.textContent = '회원 탈퇴 요청';
      const requested = document.createElement('p');
      requested.textContent = `요청 시각: ${formatKst(member.deletion_requested_at) || '확인 필요'}`;
      const identifier = document.createElement('p');
      identifier.textContent = `처리 대상 ID: ${member.user_id}`;
      const instruction = document.createElement('p');
      instruction.textContent = '활성 계약과 공유 역할을 확인한 뒤 소유자 전용 삭제 절차에서 처리하세요. 이 화면에서는 삭제하지 않습니다.';
      card.append(heading, requested, identifier, instruction);
      root.append(card);
    }
    if (!root.childElementCount) root.textContent = targetWithdrawalId ? '연결된 탈퇴 요청을 찾지 못했습니다.' : '대기 중인 회원 탈퇴 요청이 없습니다.';
    root.querySelector('[data-withdrawal-id]')?.focus();
  } catch {
    root.textContent = '회원 탈퇴 요청을 불러오지 못했습니다. 다시 로그인한 뒤 확인해 주세요.';
  } finally {
    root.removeAttribute('aria-busy');
    targetWithdrawalId = '';
  }
}
// ============================================
// 매물 모달 관련
// ============================================

/**
 * 매물 모달 관련 이벤트를 바인딩합니다.
 * - 모달 열기/닫기
 * - 거래 유형에 따른 보증금 필드 표시/숨김
 * - 이미지 선택 이벤트
 */
function bindModal() {
  if (addPropertyBtn) addPropertyBtn.addEventListener('click', () => openModal());
  document.querySelector('[data-today-add-listing]')?.addEventListener('click', () => {
    window.history.replaceState(null, '', '#properties');
    activateSection('properties');
    openModal();
  });
  if (closeModalBtn) closeModalBtn.addEventListener('click', () => closeModal());
  if (cancelModalBtn) cancelModalBtn.addEventListener('click', () => closeModal());
  if (modalOverlay) modalOverlay.addEventListener('click', () => closeModal());
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !propertyModal?.classList.contains('active')) return;
    if (e.key === 'Escape') closeModal();
    else trapModalFocus(e, propertyModal);
  });

  if (transactionTypeSelect && depositField) {
    transactionTypeSelect.addEventListener('change', (e) => {
      const value = e.target.value || '';
      const visibility = priceFieldVisibility(value);
      // 예전 전세 자료에 보증금 값이 있으면 숨기지 않고 고칠 수 있게 둔다.
      depositField.hidden = !visibility.deposit || value === '전세';
      if (monthlyRentField) monthlyRentField.hidden = !visibility.monthlyRent;
      if (priceField) {
        priceField.hidden = !visibility.price;
        priceField.querySelector('label').textContent = value === '전세' ? '전세금' : value === '매매' ? '매매가' : '가격';
      }
      updateMoneyReadouts();
    });
    for (const name of ['price','deposit','monthlyRent']) {
      const field = propertyForm.elements.namedItem(name);
      field?.addEventListener('input', updateMoneyReadouts);
    }
  }

  propertyForm?.querySelector('[data-listing-image-picker]')?.addEventListener('click', () => propertyImagesInput?.click());
  if (propertyImagesInput) {
    propertyImagesInput.addEventListener('change', onImagesSelected);
  }
}

function bindUnifiedListingEditor() {
  if (!propertyForm) return;
  listingSteps = mountListingSteps(propertyForm);
  propertyForm.querySelectorAll('[name="listingChannel"]').forEach(control => control.addEventListener('change', syncUnifiedListingEditor));
  propertyForm.elements.namedItem('tier')?.addEventListener('change', renderTierChecks);
  mountListingPaste(propertyForm, {
    focusField: name => listingSteps.focusError({[name]: true}),
    refresh: () => {
      transactionTypeSelect?.dispatchEvent(new Event('change'));
      syncUnifiedListingEditor();
    },
  });
  propertyForm.addEventListener('input', syncUnifiedListingEditor);
  propertyForm.addEventListener('change', syncUnifiedListingEditor);
  propertyForm.addEventListener('input', event => {
    const name = event.target.name;
    if (!name) return;
    const error = propertyForm.querySelector(`[data-field-error="${CSS.escape(name)}"]`);
    if (error) { error.hidden = true; error.textContent = ''; }
    for (const control of propertyForm.querySelectorAll(`[name="${CSS.escape(name)}"]`)) control.removeAttribute('aria-invalid');
  });
}

function selectedListingChannel() {
  return propertyForm?.querySelector('[name="listingChannel"]:checked')?.value || '';
}

function syncUnifiedListingEditor() {
  const channel = selectedListingChannel();
  const publicationFields = propertyForm?.querySelector('[data-publication-fields]');
  const feeFields = propertyForm?.querySelector('[data-publication-fee-fields]');
  if (publicationFields) publicationFields.hidden = channel !== 'jamsilsari';
  propertyForm.querySelector('[data-lotte-final]').hidden = channel === 'jamsilsari';
  if (feeFields) feeFields.hidden = channel !== 'jamsilsari';
  const feeBasis = propertyForm.elements.namedItem('fee_basis')?.value || '';
  const feeDetails = propertyForm.querySelector('[data-fee-details]');
  if (feeDetails) feeDetails.hidden = feeBasis !== '정액 관리비';
  if (feeBasis === '관리비 없음') propertyForm.elements.namedItem('fee').value = '0';
  const moveMode = propertyForm.elements.namedItem('move_in_mode');
  const moveDate = propertyForm.elements.namedItem('move_in_date');
  const moveValue = propertyForm.elements.namedItem('move_in');
  if (moveMode && moveValue) {
    if (!moveMode.value && moveValue.value) {
      moveMode.value = moveValue.value === '즉시' ? '즉시' : 'date';
      if (moveMode.value === 'date' && moveDate) moveDate.value = moveValue.value;
    }
    propertyForm.querySelector('[data-move-in-date]').hidden = moveMode.value !== 'date';
    moveValue.value = moveMode.value === '즉시' ? '즉시' : moveMode.value === 'date' ? moveDate?.value || '' : '';
  }
  const floor = propertyForm.elements.namedItem('floor');
  if (floor?.closest('.admin-field')) floor.closest('.admin-field').hidden = Boolean(propertyForm.elements.namedItem('floor_band').value);
  renderTierChecks();
  propertyForm.querySelector('[data-legal-house]').hidden = channel !== 'jamsilsari';
  const values = Object.fromEntries(new FormData(propertyForm));
  propertyForm.querySelector('[data-address-parts]').hidden = Boolean(!values.address || addressParts(values.address));
  const eligibility = channelEligibility(channel, values);
  const reason = propertyForm?.querySelector('[data-channel-reason]');
  if (reason) reason.textContent = channel && values.transactionType && values.address && !eligibility.eligible ? eligibility.reason : '';
  const submit = propertyForm?.querySelector('[type="submit"]');
  if (submit && !editingId) submit.textContent = channel === 'jamsilsari' ? '잠실살이에 올리기' : channel === 'lotte' ? '롯데부동산에 올리기' : '올리기';
  updateUnifiedRemainingCount();
  listingSteps.update({...values,...addressParts(values.address)});
}

function renderTierChecks() {
  const target = propertyForm?.querySelector('[data-tier-checks]');
  if (!target) return;
  const fields = [
    ['tenant_method','세입자 의뢰 거래 방식','select','tenant_listed'],
    ['landlord_consent','집주인 동의 확인','checkbox','consent'],
    ['landlord_instruction','집주인 중개 의뢰 확인','checkbox','new_lease'],
    ['price_confirmed','집주인에게 가격 확인','checkbox','new_lease'],
    ['move_in_confirmed','집주인에게 입주일 확인','checkbox','new_lease'],
    ['visited_on','해당 호실 방문일','date','site_visit'],['visitor','방문자','text','site_visit'],
    ['visit_scope','확인 범위','text','site_visit'],['visit_evidence','사진 내부 참조 또는 점검 메모','text','site_visit']
  ];
  if (!target.children.length) for (const [name,label,type,group] of fields) {
    const wrap = document.createElement('label');
    wrap.dataset.checkGroup = group;
    wrap.className = type === 'checkbox' ? 'admin-check' : 'admin-field';
    const input = document.createElement(type === 'select' ? 'select' : 'input');
    if (type === 'select') {
      input.append(new Option('선택',''),new Option('새 임대차','new_lease'),new Option('전대','sublet'),new Option('임차권 양도','assignment'));
      input.addEventListener('change', renderTierChecks);
    } else { input.type = type; input.maxLength = 300; }
    input.name = name;
    if (type === 'checkbox') wrap.append(input, ` ${label} (필수)`);
    else wrap.append(`${label} (필수)`,input);
    target.append(wrap);
  }
  const tier = propertyForm.elements.namedItem('tier')?.value;
  const method = propertyForm.elements.namedItem('tenant_method')?.value;
  const groups = new Set([tier]);
  if (tier === 'tenant_listed') groups.add(method === 'new_lease' ? 'new_lease' : ['sublet','assignment'].includes(method) ? 'consent' : '');
  for (const wrap of target.children) wrap.hidden = !groups.has(wrap.dataset.checkGroup);
  updateUnifiedRemainingCount();
}


function addressParts(address) {
  const match = String(address || '').trim().match(/^(서울(?:특별시)?|(?:부산|대구|인천|광주|대전|울산)(?:광역시)?|세종(?:특별자치시)?|[가-힣]+도)\s+(?:[가-힣]+시\s+)?([가-힣]+[시군구])(?:\s|$)/);
  return match ? {city:match[1],district:match[2]} : null;
}

function requiredUnifiedFields() {
  const names = ['listingChannel','title','transactionType','address'];
  if (!propertyForm.querySelector('[data-address-parts]').hidden) names.push('city','district');
  const tx = propertyForm.elements.namedItem('transactionType').value;
  if (['매매','전세','단기임대'].includes(tx)) names.push('price');
  if (tx === '월세') names.push('deposit','monthlyRent');
  if (selectedListingChannel() === 'jamsilsari') {
    names.push('area','use','total_floors','move_in','rooms','baths','approved_on','parking','parking_basis','fee','fee_basis','direction','direction_basis','tier','intake_channel','authority','requested_on','advertising_terms','office_verified');
    if (!propertyForm.elements.namedItem('floor_band').value) names.push('floor');
    names.push(...[...propertyForm.querySelectorAll('[data-check-group]:not([hidden]) :is(input,select)')].map(control => control.name));
  }
  return names;
}

function updateUnifiedRemainingCount() {
  const missing = requiredUnifiedFields().filter(name => {
    const control = propertyForm?.elements.namedItem(name);
    if (name === 'listingChannel') return !selectedListingChannel();
    return control?.type === 'checkbox' ? !control.checked : !String(control?.value || '').trim();
  }).length;
  const node = propertyForm?.querySelector('[data-remaining-fields]');
  if (node) node.textContent = missing ? `필수 ${missing}칸 남음` : '필수 입력 완료';
}

function updateMoneyReadouts() {
  for (const name of ['price','deposit','monthlyRent']) {
    const field = propertyForm?.elements.namedItem(name);
    const readout = propertyForm?.querySelector(`[data-money-readout="${name}"]`);
    if (readout) readout.textContent = formatStoredManwon(field?.value);
  }
}

/**
 * 문의 모달 이벤트를 바인딩합니다.
 * ESC 키로 닫기, 오버레이 클릭으로 닫기 등을 설정합니다.
 */
function bindInquiryModal() {
  const closeFns = () => closeInquiryModal();
  if (closeInquiryModalBtn) closeInquiryModalBtn.addEventListener('click', closeFns);
  if (closeInquiryModalFooterBtn) closeInquiryModalFooterBtn.addEventListener('click', closeFns);
  if (inquiryOverlay) inquiryOverlay.addEventListener('click', closeFns);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inquiryModal?.classList.contains('active')) closeInquiryModal();
  });
  if (inquiryCommentInput) {
    inquiryCommentInput.addEventListener('input', () => {
      if (inquiryCommentCount) inquiryCommentCount.textContent = `${inquiryCommentInput.value.length} / 1000`;
    });
  }
  if (inquiryCommentForm) inquiryCommentForm.addEventListener('submit', submitInquiryComment);
}

/**
 * 로그아웃 버튼 이벤트를 바인딩합니다.
 * 로그아웃 성공 후 로그인 페이지로 리다이렉트합니다.
 */
async function logout() {
  platformAdmin?.activate('');
  memberOffices?.activate('');
  if (platformRequest) closeModal();
  await signOutAdmin();
  redirectToLogin();
}

/**
 * 매물 모달을 엽니다.
 * @param {Object} [item] - 편집할 매물 데이터 (없으면 신규 생성 모드)
 * @param {string} item.id - 매물 ID
 * @param {string} item.title - 매물 제목
 * @param {Array<string>} item.images - 이미지 URL 배열
 */
async function openModal(item, requestedChannel = '', fromJoint = null, ownerAnswer = null) {
  if (fromJoint && propertyModal.classList.contains('active') && !closeModal()) return;
  listingSteps.show(0);
  if (platformRequest) {
    platformRequest = null;
    setPlatformModalMode(false);
  }
  document.getElementById(fromJoint ? 'joint-listings-section' : 'properties-section')?.append(propertyModal);
  jointSource = fromJoint;
  propertyFormContext.invalidate();
  delete propertyForm.dataset.saved;
  delete propertyForm.dataset.saving;
  propertyForm.querySelector('[type=submit]').hidden = false;
  propertyImageGeneration += 1;
  propertyImagesPending = false;
  togglePropertyFormDisabled(false);
  propertyModalReturnFocus = document.activeElement;
  editingId = item?.id || null;
  editingOwnerAnswer = ownerAnswer;
  const openContext = propertyFormContext.capture(editingId);
  editingPublication = null;
  editingHistoryLoaded = false;
  publicationRetry = null;
  unlistRetry = null;
  clearPropertyFormMessage();
  if (editingId) {
    document.getElementById('modalTitle').textContent = '매물 수정';
    fillForm(item);
    bindEditorRecordActions(item);
    editingChannel = item.visibility === '잠실살이' ? 'jamsilsari' : item.visibility === '롯데부동산' ? 'lotte' : '';
    const channel = requestedChannel || editingChannel;
    propertyForm.querySelector(`[name="listingChannel"][value="${channel}"]`)?.click();
    propertyForm.querySelector('[type="submit"]').textContent = '수정한 내용 저장';
    if (!editingChannel) setPropertyFormMessage('현재 보이는 곳을 확인하지 못해 저장할 수 없습니다. 목록을 다시 불러와 주세요.', 'error');
    propertyModal.hidden = false;
    propertyModal?.classList.add('active');
    propertyModal.scrollIntoView({block:'start'});
    syncUnifiedListingEditor();
    togglePropertyFormDisabled(true);
    setPropertyFormMessage('게시 기록을 불러오는 중입니다.', 'info');
    try {
      const rows = await platformApi.rpc('admin_list_listing_verifications', {listing_id:editingId});
      if (!propertyFormContext.isCurrent(openContext, editingId)) return;
      editingPublication = latestPublication(rows, editingId);
      if (editingChannel === 'jamsilsari' && !editingPublication) throw new Error('missing publication');
      if (editingPublication) fillPublicationForm(editingPublication);
      renderPublicationHistory(rows, editingPublication);
      editingHistoryLoaded = true;
      if (item.closed_at) setPropertyFormMessage('거래가 끝난 매물입니다. 다시 공개하려면 아래의 다시 공개를 눌러 주세요.', 'info');
      else clearPropertyFormMessage();
    } catch {
      if (!propertyFormContext.isCurrent(openContext, editingId)) return;
      editingPublication = null;
      editingHistoryLoaded = false;
      setPropertyFormMessage('게시 기록을 불러오지 못해 저장을 막았습니다. 다시 불러와 주세요.', 'error');
    } finally {
      if (propertyFormContext.isCurrent(openContext, editingId)) {
        togglePropertyFormDisabled(false);
        // 거래가 끝난 매물은 다시 공개한 뒤에만 고친다.
        propertyForm.querySelector('[type="submit"]').hidden = Boolean(item.closed_at);
      }
    }
    if (!propertyFormContext.isCurrent(openContext, editingId)) return;
    renderPropertyFieldErrors();
  } else {
    document.getElementById('modalTitle').textContent = '매물 올리기';
    propertyForm?.reset();
    propertyForm.elements.namedItem('contactPhone').value = SAFE_CONTACT_PHONE;
    transactionTypeSelect?.dispatchEvent(new Event('change'));
    renderPropertyFieldErrors();
    existingImages = [];
    uploadedImages = [];
    renderImagePreviews();
    editingChannel = '';
    renderPublicationHistory([], null);
    propertyForm.querySelector('[data-editor-record-actions]').hidden = true;
    if (fromJoint) {
      const values = {
        title:fromJoint.name, address:fromJoint.neighborhood,
        transactionType:{sale:'매매',jeonse:'전세',monthly:'월세'}[fromJoint.transaction_type],
        price:fromJoint.transaction_type === 'sale' ? fromJoint.sale_price : fromJoint.transaction_type === 'jeonse' ? fromJoint.deposit : '',
        deposit:fromJoint.transaction_type === 'monthly' ? fromJoint.deposit : '', monthlyRent:fromJoint.monthly_rent,
      };
      for (const [key,value] of Object.entries(values)) propertyForm.elements.namedItem(key).value = value ?? '';
      propertyForm.querySelector('[name="listingChannel"][value="lotte"]').checked = true;
      transactionTypeSelect.dispatchEvent(new Event('change'));
    }
  }
  initialPropertyFormSnapshot = listingFormSnapshot(propertyForm);
  if (ownerAnswer && editingHistoryLoaded) {
    for (const [name,value] of Object.entries(ownerPriceFields(ownerAnswer,item.property_type))) propertyForm.elements.namedItem(name).value = value;
    setPropertyFormMessage('집주인이 알려 준 금액을 넣었습니다. 확인한 뒤 수정한 내용을 저장해 주세요.','info');
  }
  propertyModal.hidden = false;
  propertyModal?.classList.add('active');
  propertyModal.scrollIntoView({block:'start'});
  syncUnifiedListingEditor();
  if (!editingId) listingSteps.show(0,true);
  else if (!propertyModal.contains(document.activeElement)) document.getElementById('closeModal')?.focus();
}

function fillPublicationForm(publication) {
  const values = {...(publication?.legal_display || {}), ...(publication?.verification_evidence || {}), tier:publication?.tier,
    intake_channel:publication?.intake_channel, tenant_method:publication?.tenant_method};
  if (values.location) values.address = values.location;
  for (const [key,value] of Object.entries(values.fee_items || {})) values[`fee_item_${key}`] = value;
  for (const [name,value] of Object.entries(values)) {
    const control = propertyForm.elements.namedItem(name);
    if (!control || value == null) continue;
    if (control.type === 'checkbox') control.checked = name === 'fee_unitemized' && value === true;
    else control.value = String(value);
  }
  renderTierChecks();
  for (const [name,value] of Object.entries(values)) {
    const control = propertyForm.elements.namedItem(name);
    if (!control || value == null) continue;
    if (control.type === 'checkbox') control.checked = name === 'fee_unitemized' && value === true;
    else control.value = String(value);
  }
}

function renderPublicationHistory(rows, active) {
  const details = propertyForm.querySelector('[data-publication-history]');
  const list = details?.querySelector('ol');
  if (!details || !list) return;
  const history = (Array.isArray(rows) ? rows : [])
    .filter(row => row?.listing_id === editingId)
    .sort((a,b) => String(b.verified_at || '').localeCompare(String(a.verified_at || '')));
  list.replaceChildren(...history.map(row => {
    const item = document.createElement('li');
    const tier = {owner_listed:'소유자 의뢰',site_visit:'방문 확인',tenant_listed:'임차인 의뢰',withdrawn:'게시 내림'}[row.tier];
    const evidence = row.verification_evidence || {};
    item.textContent = [formatKst(row.verified_at) || '날짜 없음',tier || '확인 등급 없음',row.intake_channel,evidence.requested_on && `의뢰일 ${evidence.requested_on}`,evidence.office_verified === true && '등록증과 신고 전화 일치 확인',evidence.landlord_consent === true && '집주인 동의 확인'].filter(Boolean).join(' · ');
    return item;
  }));
  details.hidden = history.length === 0;
}

function bindEditorRecordActions(item) {
  const actions = propertyForm.querySelector('[data-editor-record-actions]');
  if (!actions) return;
  actions.hidden = false;
  const confirm = actions.querySelector('[data-editor-confirm]');
  const schedule = actions.querySelector('[data-editor-schedule]');
  const close = actions.querySelector('[data-editor-close]');
  confirm.hidden = Boolean(item.closed_at);
  close.textContent = item.closed_at ? '다시 공개' : '거래 완료';
  confirm.onclick = async () => {
    confirm.disabled = true;
    try { await refreshAdminSession(); await confirmListingAvailable(item.id); await loadListingsAdmin(true); setPropertyFormMessage('거래 가능 여부를 확인했습니다.','success'); }
    catch { setPropertyFormMessage('거래 가능 확인에 실패했습니다. 다시 시도해 주세요.','error'); }
    finally { confirm.disabled = false; }
  };
  schedule.onclick = () => { closeModal(true); openAvailabilityPanel(item); };
  close.onclick = async () => {
    const closing = !item.closed_at;
    if (closing && !window.confirm(`「${item.title || '이 매물'}」을 거래 완료로 바꾸면 롯데부동산과 잠실살이에서 모두 내립니다. 거래 완료로 바꿀까요?`)) return;
    close.disabled = true;
    try { await refreshAdminSession(); await setListingClosed(item.id, closing); closeModal(true); await loadListingsAdmin(true); }
    catch { close.disabled = false; setPropertyFormMessage('거래 상태를 바꾸지 못했습니다. 다시 시도해 주세요.','error'); }
  };
}

/**
 * 매물 모달을 닫고 폼 상태를 초기화합니다.
 */
function closeModal(force = false) {
  if (!force && propertyForm.dataset.saving) return false;
  if (!force && propertyModal?.classList.contains('active') && hasUnsavedListingChanges(initialPropertyFormSnapshot, propertyForm) &&
      !window.confirm('저장하지 않고 닫을까요? 입력한 내용은 사라집니다.')) return false;
  propertyFormContext.invalidate();
  jointSource = null;
  delete propertyForm.dataset.saved;
  delete propertyForm.dataset.saving;
  propertyForm.querySelector('[type=submit]').hidden = false;
  propertyImageGeneration += 1;
  propertyImagesPending = false;
  togglePropertyFormDisabled(false);
  if (platformRequest) {
    platformRequest = null;
    setPlatformModalMode(false);
    depositField.hidden = true;
    monthlyRentField.hidden = true;
  }
  propertyModal?.classList.remove('active');
  propertyModal.hidden = true;
  document.body.style.overflow = '';
  propertyForm?.reset();

  propertyForm?.classList.remove('has-save-receipt');
  uploadedImages = [];
  existingImages = [];
  editingId = null;
  editingOwnerAnswer = null;
  editingPublication = null;
  editingChannel = '';
  editingHistoryLoaded = false;
  publicationRetry = null;
  unlistRetry = null;
  initialPropertyFormSnapshot = '';
  renderImagePreviews();
  clearPropertyFormMessage();
  propertyModalReturnFocus?.focus?.();
  propertyModalReturnFocus = null;
  return true;
}

function setPlatformModalMode(enabled) {
  propertyModal?.classList.toggle('request-mode', enabled);
  propertyModal?.setAttribute('role', enabled ? 'dialog' : 'region');
  propertyModal?.setAttribute('aria-labelledby', 'modalTitle');
  if (enabled) propertyModal?.setAttribute('aria-modal', 'true');
  else propertyModal?.removeAttribute('aria-modal');
  if (enabled) {
    propertyModal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  propertyForm.querySelectorAll('[data-legacy-listing-field]').forEach(field => { field.hidden = enabled; });
  document.getElementById('pf-request-verification').hidden = !enabled;
  const shortStay = transactionTypeSelect.querySelector('[data-platform-option]');
  if (enabled && !shortStay) {
    const option = new Option('단기임대', '단기임대');
    option.dataset.platformOption = '';
    transactionTypeSelect.add(option);
  } else if (!enabled) {
    shortStay?.remove();
    document.getElementById('pf-request-fields').replaceChildren();
  }
  propertyModal.querySelector('.admin-modal__header .admin-sub').hidden = enabled;
  const submit = propertyForm.querySelector('[type="submit"]');
  submit.textContent = enabled ? '잠실살이에 올리기' : '매물 저장';
  submit.disabled = enabled && !platformApi.canPublish;
}

function openPlatformRequest(request) {
  activateSection('properties');
  window.history.replaceState(null, '', '#properties');
  openModal();
  platformRequest = {id: request.id, listingId: '', linking: false};
  for (const [key, value] of Object.entries(request.draft)) {
    const control = propertyForm.elements.namedItem(key);
    if (control) control.value = value;
  }
  transactionTypeSelect.dispatchEvent(new Event('change'));
  syncUnifiedListingEditor();
  setPropertyFormMessage('요청에서 동·거래 유형·금액을 옮겼습니다. 상세 주소와 나머지는 확인한 뒤 적어 주세요. 저장하면 이 접수와 자동으로 연결됩니다.', 'info');
}

function trapModalFocus(event, modal) {
  if (event.key !== 'Tab') return;
  const focusable = Array.from(modal.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
  )).filter((element) => !element.hidden && element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function setPropertyFormMessage(message = '', status = 'info') {
  if (!propertyFormMessage) return;
  if (!message) {
    propertyFormMessage.textContent = '';
    propertyFormMessage.dataset.status = '';
    propertyFormMessage.style.display = 'none';
    propertyFormMessage.hidden = true;
    return;
  }
  propertyFormMessage.textContent = message;
  propertyFormMessage.dataset.status = status;
  propertyFormMessage.style.display = 'block';
  propertyFormMessage.hidden = false;
}

function clearPropertyFormMessage() {
  setPropertyFormMessage('');
}


/**
 * 문의 상세 모달을 엽니다.
 * @param {Object} inq - 문의 데이터 객체
 * @param {string} inq.listing_title - 매물 제목
 * @param {string} inq.name - 문의자 이름
 * @param {string} inq.phone - 전화번호
 * @param {string} inq.email - 이메일
 * @param {string} inq.status - 문의 상태 ('read' | 'unread')
 * @param {string} inq.message - 문의 내용
 * @param {string} inq.created_at - 생성 시간 (ISO 형식)
 */
function openInquiryModal(inq) {
  if (!inquiryModal) return;
  inquiryModalReturnFocus = document.activeElement;
  activeInquiryId = inq.id;
  inquiryCommentSubmitGeneration += 1;
  inquiryCommentSubmitting = false;
  inquiryFields.title.textContent = inq.listing_title || '-';
  inquiryFields.name.textContent = inq.name || '-';
  inquiryFields.phone.textContent = inq.phone || '-';
  inquiryFields.email.textContent = inq.email || '-';
  inquiryFields.status.replaceChildren(createStatusBadge(inq.status));
  inquiryFields.created.textContent = formatKst(inq.created_at) || '-';
  inquiryFields.message.textContent = inq.message || '-';
  if (inquiryCommentInput) inquiryCommentInput.value = '';
  if (inquiryCommentCount) inquiryCommentCount.textContent = '0 / 1000';
  const submitButton = inquiryCommentForm?.querySelector('button[type="submit"]');
  if (submitButton) submitButton.disabled = false;
  setInquiryCommentStatus('');
  inquiryModal.classList.add('active');
  document.body.style.overflow = 'hidden';
  closeInquiryModalBtn?.focus();
  loadInquiryComments(inq.id);
}

function setInquiryCommentStatus(message, status = 'info') {
  if (!inquiryCommentsStatus) return;
  inquiryCommentsStatus.textContent = message;
  inquiryCommentsStatus.dataset.status = status;
  inquiryCommentsStatus.hidden = !message;
}

function renderInquiryComments(comments) {
  if (!inquiryCommentsList) return;
  inquiryCommentsList.replaceChildren();
  if (!comments.length) {
    const empty = document.createElement('li');
    empty.className = 'admin-inquiry-comments__empty';
    empty.textContent = '아직 내부 코멘트가 없습니다.';
    inquiryCommentsList.appendChild(empty);
    return;
  }
  comments.forEach((comment) => {
    const item = document.createElement('li');
    item.className = 'admin-inquiry-comment';
    const commentBody = document.createElement('p');
    commentBody.textContent = comment.body;
    const commentMeta = document.createElement('span');
    commentMeta.textContent = `관리자 · ${formatKst(comment.created_at) || '-'}`;
    item.append(commentBody, commentMeta);
    inquiryCommentsList.appendChild(item);
  });
}

async function loadInquiryComments(inquiryId) {
  const generation = ++inquiryCommentLoadGeneration;
  if (inquiryCommentsList) {
    const loading = document.createElement('li');
    loading.className = 'admin-inquiry-comments__empty';
    loading.textContent = '코멘트를 불러오는 중입니다.';
    inquiryCommentsList.replaceChildren(loading);
  }
  try {
    const response = await listInquiryCommentsAdmin(inquiryId);
    if (generation !== inquiryCommentLoadGeneration || inquiryId !== activeInquiryId) return;
    if (!response?.ok) {
      renderInquiryComments([]);
      setInquiryCommentStatus('코멘트를 불러오지 못했습니다.', 'error');
      return;
    }
    renderInquiryComments(response.data || []);
  } catch (err) {
    console.error('문의 코멘트 로드 실패', err);
    if (generation !== inquiryCommentLoadGeneration || inquiryId !== activeInquiryId) return;
    renderInquiryComments([]);
    setInquiryCommentStatus('코멘트를 불러오지 못했습니다.', 'error');
  }
}

async function submitInquiryComment(event) {
  event.preventDefault();
  if (!activeInquiryId || !inquiryCommentInput) return;
  if (inquiryCommentSubmitting) return;
  const submittedInputValue = inquiryCommentInput.value;
  const body = submittedInputValue.trim();
  if (!body || body.length > 1000) {
    setInquiryCommentStatus('코멘트는 1자 이상 1,000자 이하로 입력하세요.', 'error');
    return;
  }
  const inquiryId = activeInquiryId;
  const submitGeneration = ++inquiryCommentSubmitGeneration;
  inquiryCommentSubmitting = true;
  const submitButton = inquiryCommentForm?.querySelector('button[type="submit"]');
  if (submitButton) submitButton.disabled = true;
  setInquiryCommentStatus('코멘트를 저장하는 중입니다.');
  try {
    await createInquiryCommentAdmin(inquiryId, body);
    if (!isCurrentInquiryCommentSubmit(submitGeneration, inquiryId)) return;
    if (inquiryCommentInput.value === submittedInputValue) {
      inquiryCommentInput.value = '';
      if (inquiryCommentCount) inquiryCommentCount.textContent = '0 / 1000';
    }
    setInquiryCommentStatus('코멘트를 저장했습니다.', 'success');
    await loadInquiryComments(inquiryId);
  } catch (err) {
    console.error('문의 코멘트 저장 실패', err);
    if (!isCurrentInquiryCommentSubmit(submitGeneration, inquiryId)) return;
    setInquiryCommentStatus('댓글을 저장하지 못했습니다.', 'error');
  } finally {
    if (isCurrentInquiryCommentSubmit(submitGeneration, inquiryId)) {
      inquiryCommentSubmitting = false;
      if (submitButton) submitButton.disabled = false;
    }
  }
}

function isCurrentInquiryCommentSubmit(submitGeneration, inquiryId) {
  return submitGeneration === inquiryCommentSubmitGeneration && inquiryId === activeInquiryId;
}

/**
 * 문의 모달을 닫습니다.
 */
function closeInquiryModal() {
  activeInquiryId = null;
  inquiryCommentLoadGeneration += 1;
  inquiryCommentSubmitGeneration += 1;
  inquiryCommentSubmitting = false;
  inquiryModal?.classList.remove('active');
  document.body.style.overflow = '';
  inquiryModalReturnFocus?.focus?.();
  inquiryModalReturnFocus = null;
}

// ============================================
// 이미지 처리
// ============================================

/**
 * 이미지 파일이 선택되었을 때 호출됩니다.
 * 최대 10개까지 허용하며, 5MB 초과 파일은 거부합니다.
 * 모든 이미지는 자동으로 리사이징됩니다.
 *
 * @async
 * @param {Event} e - 파일 입력 이벤트
 */
async function onImagesSelected(e) {
  const generation = ++propertyImageGeneration;
  const files = Array.from(e.target.files || []);
  if (files.length + uploadedImages.length > 10) {
    setPropertyFormMessage('최대 10개의 이미지만 업로드할 수 있습니다.', 'error');
    return;
  }
  if (!files.length) return;
  propertyImagesPending = true;
  togglePropertyFormDisabled(true);
  if (imagePreviewContainer) {
    imagePreviewContainer.innerHTML = '<div style="color: var(--admin-muted); padding: 12px;">이미지 처리 중...</div>';
  }
  setPropertyFormMessage('이미지를 처리하고 있습니다...', 'info');
  try {
    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) {
        setPropertyFormMessage(`${file.name} (이)가 5MB 용량 제한을 초과했습니다.`, 'error');
        continue;
      }
      const resizedFile = await resizeImage(file);
      const preview = await readFileAsDataUrl(resizedFile);
      if (generation !== propertyImageGeneration || !propertyModal?.classList.contains('active')) return;
      uploadedImages.push({
        file: resizedFile,
        preview,
        originalSize: file.size,
        resizedSize: resizedFile.size
      });
      renderImagePreviews();
    }
    if (generation === propertyImageGeneration) setPropertyFormMessage('이미지가 준비되었습니다.', 'success');
  } catch (error) {
    if (generation === propertyImageGeneration) setPropertyFormMessage(error?.message || '이미지를 처리하지 못했습니다.', 'error');
  } finally {
    if (generation === propertyImageGeneration) {
      propertyImagesPending = false;
      togglePropertyFormDisabled(false);
    }
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('이미지 미리보기를 읽지 못했습니다.'));
    reader.onabort = () => reject(new Error('이미지 미리보기가 취소되었습니다.'));
    reader.readAsDataURL(file);
  });
}

/**
 * 이미지 미리보기를 렌더링합니다.
 * 기존 이미지와 새로 업로드된 이미지를 모두 표시하며,
 * 각 이미지에 삭제 버튼이 포함됩니다.
 */
function renderImagePreviews() {
  if (!imagePreviewContainer) return;
  imagePreviewContainer.innerHTML = '';
  if (existingImages.length) {
    existingImages.forEach((url, index) => {
      const item = document.createElement('div');
      item.className = 'admin-image-preview__item';
      const imgEl = document.createElement('img');
      imgEl.src = url;
      const removeBtn = document.createElement('button');
      removeBtn.className = 'admin-image-preview__remove';
      removeBtn.innerHTML = '×';
      removeBtn.type = 'button';
      removeBtn.onclick = () => {
        existingImages.splice(index, 1);
        renderImagePreviews();
      };
      const keepEl = document.createElement('div');
      keepEl.className = 'admin-image-preview__size';
      keepEl.textContent = '기존 이미지';
      item.appendChild(imgEl);
      item.appendChild(removeBtn);
      item.appendChild(keepEl);
      imagePreviewContainer.appendChild(item);
    });
  }
  uploadedImages.forEach((img, index) => {
    const item = document.createElement('div');
    item.className = 'admin-image-preview__item';
    const imgEl = document.createElement('img');
    imgEl.src = img.preview;
    const removeBtn = document.createElement('button');
    removeBtn.className = 'admin-image-preview__remove';
    removeBtn.innerHTML = '×';
    removeBtn.type = 'button';
    removeBtn.onclick = () => {
      uploadedImages.splice(index, 1);
      renderImagePreviews();
    };
    const sizeEl = document.createElement('div');
    sizeEl.className = 'admin-image-preview__size';
    sizeEl.textContent = formatFileSize(img.resizedSize);
    item.appendChild(imgEl);
    item.appendChild(removeBtn);
    item.appendChild(sizeEl);
    imagePreviewContainer.appendChild(item);
  });
}

// ============================================
// 매물 폼 처리
// ============================================

/**
 * 매물 폼 제출 이벤트를 바인딩합니다.
 * 폼 데이터를 수집하고 이미지를 업로드한 후 백엔드에 전송합니다.
 */
function bindPropertyForm() {
  if (!propertyForm) return;
  propertyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!listingSteps.isFinal()) return;
    if (propertyImagesPending) {
      setPropertyFormMessage('이미지 처리가 끝날 때까지 기다려 주세요.', 'info');
      return;
    }
    const formData = new FormData(propertyForm);
    formData.delete('images');
    const propertyData = canonicalListingValues(Object.fromEntries(formData.entries()));
    const channel = selectedListingChannel();
    const submittedJoint = jointSource;
    const fieldErrors = validateListingFields(propertyData);
    if (!channel) fieldErrors.listingChannel = '게시할 곳을 선택해 주세요.';
    if (submittedJoint && channel !== 'lotte') fieldErrors.listingChannel = '공동중개 매물은 롯데부동산에만 올릴 수 있습니다.';
    if (!String(propertyData.address || '').trim()) fieldErrors.address = '주소를 입력해 주세요.';
    const eligibility = channelEligibility(channel, propertyData);
    if (channel && propertyData.transactionType && propertyData.address && !eligibility.eligible) fieldErrors.address = eligibility.reason;
    let publication = null;
    if (channel === 'jamsilsari') {
      if (!String(propertyData.tier || '').trim()) fieldErrors.tier = '확인 등급을 선택해 주세요.';
      const publicationData = new Map(formData.entries());
      publicationData.set('location', String(propertyData.address || '').trim());
      for (const [name,value] of Object.entries(publicationPriceValues(propertyData))) publicationData.set(name, value == null ? '' : String(value));
      const detailed = publicationFieldErrors(publicationData, {tier:propertyData.tier,tx:propertyData.transactionType,ownFields:true});
      for (const [name,message] of Object.entries(detailed)) fieldErrors[name === 'location' ? 'address' : name] ??= message;
      publication = publicationPayload(publicationData, {
        listingId: editingId || '00000000-0000-4000-8000-000000000001', tier:propertyData.tier,
        tx:propertyData.transactionType, ownFields:true
      });
      if (!publication && !Object.keys(fieldErrors).length) fieldErrors.tier = '의뢰 확인 내용을 다시 확인해 주세요.';
    }
    for (const name of requiredUnifiedFields()) {
      if (fieldErrors[name]) continue;
      const control = propertyForm.elements.namedItem(name);
      if (name !== 'listingChannel' && (control?.type === 'checkbox' ? !control.checked : !String(control?.value ?? '').trim())) {
        fieldErrors[name] = control?.type === 'checkbox' ? '이 내용을 확인해 주세요.' : '이 칸을 채워 주세요.';
      }
    }
    renderPropertyFieldErrors(fieldErrors);
    if (fieldErrors.fee || fieldErrors.fee_unitemized) {
      const feeDetails = propertyForm.querySelector('[data-fee-details]');
      if (feeDetails) feeDetails.open = true;
    }
    if (Object.keys(fieldErrors).length || (channel === 'jamsilsari' && !publication)) {
      listingSteps.focusError(fieldErrors);
      return;
    }
    if (editingId && (!editingChannel || !editingHistoryLoaded || (editingChannel === 'jamsilsari' && !editingPublication))) {
      setPropertyFormMessage('현재 게시 기록을 확인하지 못해 저장할 수 없습니다. 목록을 다시 불러와 주세요.', 'error');
      return;
    }
    if (propertyForm.dataset.saving || propertyForm.dataset.saved) return;
    if (channel === 'jamsilsari') {
      const readinessContext = propertyFormContext.capture(editingId);
      propertyForm.dataset.saving = 'true';
      let ready = false;
      try { ready = await platformApi.rpc('pf_h1_fields_ready') === true; } catch { /* Missing or unavailable is closed. */ }
      if (!propertyFormContext.isCurrent(readinessContext, editingId)) return;
      delete propertyForm.dataset.saving;
      if (!ready) { setPropertyFormMessage('잠실살이 게시 준비 상태를 확인하지 못했습니다. 저장하지 않았습니다.', 'error'); return; }
    }
    if (editingId && channel !== editingChannel) {
      const explanation = channel === 'jamsilsari'
        ? '롯데부동산 목록에서 빠지고 잠실살이 매물 목록에 보입니다.'
        : '잠실살이에서 내리고 롯데부동산 목록에 다시 보입니다.';
      if (!window.confirm(`${explanation} 게시할 곳을 바꿀까요?`)) return;
    }
    Object.assign(propertyData, addressParts(propertyData.address) || {});
    const submitContext = propertyFormContext.capture(editingId);
    const submittedEditingId = editingId;
    const submittedOwnerAnswer = editingOwnerAnswer;
    const submittedImages = [...uploadedImages];
    const submittedExistingImages = [...existingImages];
    const isCurrentPropertySubmit = () => propertyFormContext.isCurrent(submitContext, editingId);
    if (submittedJoint && !submittedJoint.photo_allowed && submittedImages.length) {
      setPropertyFormMessage('사진 사용 허락을 먼저 확인해 주세요.', 'error');
      return;
    }

    try {
      setPropertyFormMessage('이미지와 매물 정보를 저장하는 중입니다.', 'info');
      propertyForm.dataset.saving = 'true';
      togglePropertyFormDisabled(true);
      const imageUrls = await uploadImagesToSupabase(submittedImages);
      if (!isCurrentPropertySubmit()) return;
      const payload = buildAdminListingPayload(propertyData.transactionType === '월세' ? {...propertyData, price:propertyData.monthlyRent} : propertyData, imageUrls);
      let listingId = submittedEditingId;
      const freshAdmin = await requireCurrentAdmin();
      if (!isCurrentPropertySubmit()) return;
      currentAdmin = freshAdmin;
      if (submittedEditingId) {
        if (submittedOwnerAnswer && !await ownerCheck.isCurrent(submittedOwnerAnswer)) {
          setPropertyFormMessage('집주인 답변이 달라졌습니다. 오늘 할 일에서 다시 열어 주세요.','error');
          return;
        }
        if (!isCurrentPropertySubmit()) return;
        payload.images = [...submittedExistingImages, ...imageUrls];
        await updateListing(submittedEditingId, payload);
        propertyForm.dataset.saved = 'true'; // Never resubmit stale edit values after the listing write.
      } else {
        payload.images = imageUrls;
        propertyForm.dataset.saved = 'true'; // An unconfirmed insert must not be resubmitted.
        const id = crypto.randomUUID();
        if (submittedJoint) {
          try {
            const result = await platformApi.rpc('pf_admin_joint_create_listing', {
              p_id: submittedJoint.id,
              p_listing: {...mapListingPayloadToDatabase(payload), id, contact_phone: SAFE_CONTACT_PHONE},
            });
            listingId = result === id ? id : null;
          } catch (error) {
            if (!isCurrentPropertySubmit()) return;
            if (['23514','23505','P0002'].includes(error?.code)) {
              await jointLedger.load();
              if (isCurrentPropertySubmit()) setPropertyFormMessage('공개 허락이나 연결 상태가 달라졌습니다. 공동중개 매물 목록을 다시 확인해 주세요.', 'error');
              return;
            }
            const rows = await platformApi.rpc('pf_admin_joint_list').catch(() => []);
            listingId = rows?.find(row => row.id === submittedJoint.id)?.listing_id === id ? id : null;
          }
        } else listingId = await createListingWithReadback(payload, id);
        if (!isCurrentPropertySubmit()) return;
        if (!listingId) {
          await loadListingsAdmin(true);
          if (submittedJoint) await jointLedger.load();
          if (!isCurrentPropertySubmit()) return;
          setPropertyFormMessage('저장 응답을 받지 못해 결과를 확인할 수 없습니다. 자동으로 다시 저장하지 않습니다. 목록을 확인해 주세요.', 'error');
          return;
        }
      }
      if (!isCurrentPropertySubmit()) return;
      if (!submittedEditingId && platformRequest) {
        platformRequest.listingId = listingId;
        platformRequest.channel = channel;
      }
      if (channel === 'jamsilsari') {
        publication.listing_id = listingId;
        const outcome = await publishUnifiedListing(listingId, publication, editingPublication);
        if (outcome !== 'published') return;
      } else if (submittedEditingId && editingChannel === 'jamsilsari') {
        const outcome = await unlistUnifiedListing(listingId);
        if (outcome !== 'unlisted') return;
      }
      if (!isCurrentPropertySubmit()) return;
      if (!submittedEditingId && platformRequest && !await linkPendingListingRequest(platformRequest)) return;
      const ownerReviewFailed = submittedOwnerAnswer && !await ownerCheck.finishPrice(submittedOwnerAnswer).catch(() => false);
      if (submittedOwnerAnswer) refreshToday?.('owners');
      if (!isCurrentPropertySubmit()) return;
      uploadedImages = [];
      existingImages = [];
      renderImagePreviews();
      initialPropertyFormSnapshot = listingFormSnapshot(propertyForm);
      await loadListingsAdmin(true);
      if (submittedJoint) await jointLedger.load();
      if (!isCurrentPropertySubmit()) return;
      showUnifiedCompletion(listingId, channel, Boolean(submittedEditingId));
      if (ownerReviewFailed) setPropertyFormMessage('매물은 저장했습니다. 집주인 답변은 오늘 할 일에서 확인해 주세요.','info');
    } catch (err) {
      if (!isCurrentPropertySubmit()) return;
      console.error('매물 저장 실패:', err);
      setPropertyFormMessage(err?.message || '매물 저장 중 오류가 발생했습니다.', 'error');
    } finally {
      if (isCurrentPropertySubmit()) {
        delete propertyForm.dataset.saving;
        togglePropertyFormDisabled(false);
        if (propertyForm.dataset.saved) propertyForm.querySelector('[type=submit]').hidden = true;
      }
    }
  });
}

async function linkPendingListingRequest(request) {
  if (!request || request !== platformRequest || request.linking || !request.listingId) return false;
  request.linking = true;
  try {
    await linkListingRequest(platformApi.rpc, request.id, request.listingId);
    if (platformRequest !== request) return false;
    platformRequest = null;
    platformAdmin.refreshRequests();
    return true;
  } catch {
    if (platformRequest === request) showRequestLinkFailure(request);
    return false;
  } finally {
    request.linking = false;
  }
}

function showRequestLinkFailure(request) {
  const context = propertyFormContext.capture(editingId);
  setPropertyFormMessage('매물은 저장됐어요. 접수 연결만 다시 시도해 주세요', 'error');
  const retry = createAdminButton('접수 연결 다시 시도', 'admin-primary');
  retry.dataset.retryRequestLink = '';
  retry.addEventListener('click', async () => {
    if (platformRequest !== request || request.linking) return;
    retry.disabled = true;
    const linked = await linkPendingListingRequest(request);
    retry.disabled = false;
    if (linked) {
      await loadListingsAdmin(true);
      if (propertyFormContext.isCurrent(context, editingId)) {
        showUnifiedCompletion(request.listingId, request.channel, false);
      }
    }
  });
  propertyFormMessage.append(' ', retry);
}

async function publishUnifiedListing(listingId, payload, before) {
  try {
    if (!await platformApi.rpc('admin_record_listing_verification', payload)) throw new Error('게시 응답 없음');
    publicationRetry = null;
    return 'published';
  } catch {
    try {
      const rows = await platformApi.rpc('admin_list_listing_verifications', {listing_id:listingId});
      const after = latestPublication(rows, listingId);
      if (after && after.verified_at !== before?.verified_at && ['tier','transaction_type','intake_channel','tenant_method'].every(key => (after[key] ?? null) === (payload[key] ?? null)) && Object.entries(payload.legal_display).every(([key,value]) => JSON.stringify(after.legal_display?.[key]) === JSON.stringify(value))) {
        publicationRetry = null;
        return 'published';
      }
      if (after && after.verified_at !== before?.verified_at) throw new Error('unrelated verification');
      const visible = await resolveLotteRealListingChannelState(getSupabaseClient(),listingId);
      if (visible === 'unknown' || (after ? visible !== 'jamsilsari' : visible !== 'lotte')) throw new Error('unverified visibility');
      publicationRetry = {listingId, payload, before};
      await loadListingsAdmin(true);
      showPublicationFailure(visible);
      return 'failed';
    } catch {
      publicationRetry = null;
      await loadListingsAdmin(true);
      setPropertyFormMessage('매물은 저장됐습니다. 잠실살이 게시 결과는 확인하지 못했습니다. 자동으로 다시 올리지 않습니다. 목록을 확인해 주세요.', 'error');
      return 'unknown';
    }
  }
}

async function unlistUnifiedListing(listingId) {
  try {
    await platformApi.rpc('admin_unlist_from_platform', {listing_id:listingId, reason:'게시할 곳 변경'});
    unlistRetry = null;
    return 'unlisted';
  } catch {
    try {
      const rows = await platformApi.rpc('admin_list_listing_verifications', {listing_id:listingId});
      const status = unlistReadbackStatus(rows, listingId);
      if (status === 'applied') {
        unlistRetry = null;
        return 'unlisted';
      }
      if (status === 'not_applied') {
        unlistRetry = {listingId};
        await loadListingsAdmin(true);
        showUnlistFailure();
        return 'failed';
      }
      throw new Error('unknown unlist state');
    } catch {
      unlistRetry = null;
      await loadListingsAdmin(true);
      setPropertyFormMessage('매물은 저장됐습니다. 잠실살이에서 내렸는지는 확인하지 못했습니다. 자동으로 다시 처리하지 않습니다. 목록을 확인해 주세요.', 'error');
      return 'unknown';
    }
  }
}

function showUnlistFailure() {
  setPropertyFormMessage('매물은 저장됐지만 잠실살이에는 이전 내용이 그대로 보입니다.', 'error');
  const retry = createAdminButton('다시 내리기', 'admin-primary');
  retry.addEventListener('click', async () => {
    const listingId = unlistRetry?.listingId;
    if (!listingId) return;
    retry.disabled = true;
    const outcome = await unlistUnifiedListing(listingId);
    retry.disabled = false;
    if (outcome === 'unlisted') {
      await loadListingsAdmin(true);
      showUnifiedCompletion(listingId, 'lotte', true);
    }
  });
  propertyFormMessage.append(' ', retry);
}

function showPublicationFailure(visible) {
  const context = propertyFormContext.capture(editingId);
  const message = visible === 'jamsilsari'
    ? '매물은 저장됐지만 잠실살이에는 이전 게시 내용이 그대로 보입니다.'
    : '매물은 저장됐고 지금은 롯데부동산에 보입니다. 잠실살이에는 아직 올리지 못했습니다.';
  setPropertyFormMessage(message, 'error');
  const retry = createAdminButton('다시 올리기', 'admin-primary');
  retry.addEventListener('click', async () => {
    if (!publicationRetry) return;
    const {listingId,payload,before} = publicationRetry;
    retry.disabled = true;
    const outcome = await publishUnifiedListing(listingId,payload,before);
    retry.disabled = false;
    if (outcome === 'published' && propertyFormContext.isCurrent(context, editingId)) {
      if (platformRequest?.listingId === listingId && !await linkPendingListingRequest(platformRequest)) return;
      await loadListingsAdmin(true);
      if (propertyFormContext.isCurrent(context, editingId)) {
        showUnifiedCompletion(listingId,'jamsilsari',Boolean(editingId));
      }
    }
  });
  propertyFormMessage.append(' ',retry);
}

function showUnifiedCompletion(listingId, channel, edited) {
  const message = edited ? '수정한 내용을 저장했습니다.' : channel === 'jamsilsari' ? '잠실살이에 올렸습니다.' : '롯데부동산에 올렸습니다.';
  setPropertyFormMessage(message, 'success');
  const actions = document.createElement('span');
  actions.className = 'admin-message__actions';
  const view = createAdminButton('손님 화면 보기','admin-btn admin-btn--ghost');
  view.addEventListener('click', () => window.open(channel === 'jamsilsari' ? `../jamsilsari/listing.html?id=${encodeURIComponent(listingId)}` : `../listing-detail.html?id=${encodeURIComponent(listingId)}`,'_blank','noopener'));
  const another = createAdminButton('매물 하나 더 추가','admin-btn admin-btn--ghost');
  another.addEventListener('click', () => {
    closeModal(true);
    window.history.replaceState(null, '', '#properties');
    activateSection('properties');
    openModal();
  });
  const list = createAdminButton('목록으로','admin-btn admin-btn--ghost');
  list.addEventListener('click', () => closeModal(true));
  actions.append(view,another,list);
  propertyFormMessage.append(' ',actions);
}

function renderPropertyFieldErrors(errors = {}) {
  for (const name of Object.keys(errors)) {
    if (propertyForm.querySelector(`[data-field-error="${CSS.escape(name)}"]`)) continue;
    const control = propertyForm.elements.namedItem(name);
    if (!control?.closest) continue;
    const message = document.createElement('small');
    message.className = 'admin-field-error';
    message.dataset.fieldError = name;
    (control.closest('.admin-field, .admin-check, label') || control.parentElement).append(message);
  }
  propertyForm?.querySelectorAll('[data-field-error]').forEach(node => {
    const message = errors[node.dataset.fieldError] || '';
    node.textContent = message;
    node.hidden = !message;
    for (const control of propertyForm.querySelectorAll(`[name="${CSS.escape(node.dataset.fieldError)}"]`)) {
      control.setAttribute('aria-invalid', message ? 'true' : 'false');
    }
  });
}

async function requireCurrentAdmin() {
  const session = await refreshAdminSession();
  const user = session?.user || null;
  if (!user || user.app_metadata?.role !== 'admin') {
    throw new Error('관리자 권한을 다시 확인할 수 없습니다. 다시 로그인해 주세요.');
  }
  return user;
}

// Existing auth owns session refresh. Coalesce parallel read checks; M1 enforces
// admin independently on every RPC and RLS read.
let platformRoleCheck;
function requirePlatformAdmin() {
  platformRoleCheck ??= getCurrentSessionUser().then(user => {
    if (user?.app_metadata?.role !== 'admin') throw new Error('관리자 권한이 필요합니다.');
    return user;
  }).finally(() => { platformRoleCheck = null; });
  return platformRoleCheck;
}

/**
 * 이미지를 Supabase 스토리지에 업로드합니다.
 *
 * @async
 * @param {Array<Object>} images - 업로드할 이미지 배열
 * @param {File} images[].file - 이미지 파일 객체
 * @returns {Promise<Array<string>>} 업로드된 이미지 URL 배열
 */
async function uploadImagesToSupabase(images) {
  if (!images || images.length === 0) return [];
  const urls = [];
  for (let idx = 0; idx < images.length; idx++) {
    const img = images[idx];
    try {
      const res = await uploadImage(img.file);
      if (!res?.url) throw new Error('이미지 URL 생성에 실패했습니다.');
      urls.push(res.url);
    } catch (err) {
      console.error('이미지 업로드 실패', err);
      throw new Error(`이미지 업로드 실패 (${idx + 1}/${images.length}): ${err?.message || '알 수 없는 오류'}`);
    }
  }
  return urls;
}

/**
 * 매물 폼의 활성화 상태를 토글합니다.
 * 제출 중에는 폼을 비활성화하여 중복 제출을 방지합니다.
 *
 * @param {boolean} isDisabled - 비활성화 여부
 */
function togglePropertyFormDisabled(isDisabled) {
  const submit = propertyForm?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = isDisabled;
  if (propertyImagesInput) propertyImagesInput.disabled = isDisabled;
  const inputs = propertyForm?.querySelectorAll('input, select, textarea');
  inputs?.forEach((input) => {
    input.disabled = isDisabled;
  });
  if (isDisabled) {
    propertyForm?.classList.add('is-disabled');
  } else {
    propertyForm?.classList.remove('is-disabled');
    propertyForm.querySelector('[name="listingChannel"][value="jamsilsari"]').disabled = Boolean(jointSource);
    const photoDisabled = Boolean(jointSource && !jointSource.photo_allowed);
    propertyForm.querySelector('[data-listing-image-picker]').disabled = propertyImagesInput.disabled = photoDisabled;
    const note = propertyForm.querySelector('[data-joint-editor-note]');
    note.hidden = !jointSource;
    note.textContent = jointSource ? `공동중개 매물은 롯데부동산에만 올릴 수 있습니다.${photoDisabled ? ' 사진 사용 허락이 없어 사진은 추가할 수 없습니다.' : ''}` : '';
  }
}

/**
 * 매물 수정 시 폼을 데이터로 채웁니다.
 *
 * @param {Object} item - 매물 데이터 객체
 * @param {string} item.title - 매물 제목
 * @param {string} item.property_type - 부동산 타입
 * @param {number} item.price - 가격
 * @param {string} item.address - 주소
 * @param {Array<string>} item.images - 이미지 URL 배열
 * @param {Object} item.metadata - 메타데이터
 * @param {number} item.metadata.deposit - 보증금
 */
function fillForm(item) {
  if (!propertyForm) return;
  propertyForm.querySelector('[name="title"]').value = item.title || '';
  propertyForm.querySelector('[name="transactionType"]').value = item.property_type || '';
  propertyForm.querySelector('[name="price"]').value = item.price || '';
  const depositVal = item.deposit ?? item.metadata?.deposit ?? '';
  if (propertyForm.querySelector('[name="deposit"]')) {
    propertyForm.querySelector('[name="deposit"]').value = depositVal;
  }
  if (propertyForm.querySelector('[name="monthlyRent"]')) {
    propertyForm.querySelector('[name="monthlyRent"]').value = item.monthly_rent ?? item.metadata?.monthly_rent ?? '';
  }
  // Trigger change to show/hide deposit field
  const event = new Event('change');
  propertyForm.querySelector('[name="transactionType"]').dispatchEvent(event);
  propertyForm.querySelector('[name="address"]').value = item.address || '';
  propertyForm.querySelector('[name="city"]').value = item.city || '';
  propertyForm.querySelector('[name="district"]').value = item.district || '';
  propertyForm.querySelector('[name="contactName"]').value = item.contact_name || '';
  propertyForm.querySelector('[name="contactPhone"]').value = SAFE_CONTACT_PHONE;
  propertyForm.querySelector('[name="contactEmail"]').value = item.contact_email || '';
  propertyForm.querySelector('[name="description"]').value = item.description || '';
  existingImages = Array.isArray(item.images) ? item.images : [];
  renderImagePreviews();
}

// ============================================
// 유틸리티 함수
// ============================================

/**
 * 이미지를 캔버스를 사용하여 리사이징합니다.
 * 가로세로 비율을 유지하며 최대 크기 이내로 조정합니다.
 *
 * @async
 * @param {File} file - 원본 이미지 파일
 * @param {number} [maxWidth=1920] - 최대 너비
 * @param {number} [maxHeight=1080] - 최대 높이
 * @param {number} [quality=0.85] - JPEG 압축 품질 (0-1)
 * @returns {Promise<File>} 리사이징된 이미지 파일
 */
async function resizeImage(file, maxWidth = 1920, maxHeight = 1080, quality = 0.85) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width *= ratio;
          height *= ratio;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }));
        }, 'image/jpeg', quality);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 파일 크기를 사람이 읽을 수 있는 형식으로 포맷팅합니다.
 *
 * @param {number} bytes - 바이트 크기
 * @returns {string} 포맷팅된 문자열 (예: '1.5 MB')
 */
function formatFileSize(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
}

/**
 * 날짜를 한국 시간대(KST)로 포맷팅합니다.
 *
 * @param {string} ts - ISO 8601 형식의 타임스탬프
 * @returns {string} 포맷팅된 날짜 문자열
 */
function formatKst(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('ko-KR', {
      timeZone: 'Asia/Seoul', year:'numeric', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'
    });
  } catch {
    return '';
  }
}

// ============================================
// 시장 글 관리
// ============================================

function formatKstDate(ts) {
  if (!ts) return '날짜 없음';
  const date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return '날짜 없음';
  return date.toLocaleDateString('ko-KR', {timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric'});
}

async function loadReportsAdmin() {
  if (!reportsTbody) return;
  setTableMessage(reportsTbody, 4, '불러오는 중...');
  try {
    const reports = await listReports({ limit: 50 });
    if (!reports || reports.length === 0) {
      setTableMessage(reportsTbody, 4, '시장 글이 없습니다.');
      return;
    }

    reportsTbody.replaceChildren();
    reports.forEach((report) => {
      const tr = document.createElement('tr');
      appendTextCell(tr, report.title || '제목 없음');
      appendTextCell(tr, formatKstDate(report.created_at));
      const statusCell = document.createElement('td');
      statusCell.appendChild(createStatusBadge(report.status, true));
      tr.appendChild(statusCell);
      const actionCell = document.createElement('td');
      const actions = document.createElement('div');
      actions.className = 'admin-table-actions';
      const viewButton = createAdminButton('글 보기', 'admin-btn admin-btn--ghost', { viewReport: report.slug });
      actions.append(viewButton);
      actionCell.appendChild(actions);
      tr.appendChild(actionCell);
      labelTableCells(reportsTbody, tr);
      reportsTbody.appendChild(tr);
    });

    reportsTbody.querySelectorAll('[data-view-report]').forEach((btn) => {
      btn.addEventListener('click', () => window.open(reportStaticHref(btn.dataset.viewReport), '_blank'));
    });
  } catch (err) {
    console.error('시장 글 관리 로드 실패', err);
    setTableMessage(reportsTbody, 4, '시장 글을 불러오지 못했습니다.');
  }
}
