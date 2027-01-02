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
  listListingsAdmin
} from './services/backendAdapter.js';
import { getSupabaseClient } from './config/supabaseConfig.js';
import { SAFE_CONTACT_PHONE } from './utils/contactPhone.mjs';
import { inquiryRows } from './adminInquiryBoard.mjs';
import { mountAdminCustomers } from './adminCustomers.mjs';

import { reportStaticHref } from './utils/reportUrls.mjs';
import { listReports } from './services/reportAdapter.js';
import { signOutAdmin, getCurrentSessionUser, refreshAdminSession } from './services/authService.js';
import { buildAdminListingPayload, mapListingPayloadToDatabase } from './utils/adminListingPayload.mjs';
import { mountAdminJointLedger } from './adminJointLedger.mjs';
import { mountAdminPortalPosting } from './adminPortalPosting.mjs';
import { draftPhotoFiles, mountMessengerDrafts } from './adminMessengerDrafts.mjs';
import { mountListingNotes } from './adminListingNotes.mjs';
import { createFormContextGeneration } from './utils/formContextGeneration.mjs';
import { bindAvailabilityPanel, openAvailabilityPanel } from './adminAvailability.js';
import { createAdminPlatformApi, linkListingRequest, mountAdminPlatform } from './adminPlatform.js';
import { seekRows } from './adminSeeks.mjs';
import { mountAdminVisits } from './adminVisits.mjs';
import { mountAdminFeedback } from './adminFeedback.mjs';
import { importedAlreadyPosted, importedAlreadyPostedMessage, importedListingPrefill, mountAdminImportedListings, showImportedReviewNotes } from './adminImportedListings.mjs';
import { loadAllSeekPages, prepareSeekListings } from './adminSeekMatch.mjs';
import { buildIntroCandidates, loadIntroPages } from './adminMatchIntro.mjs';
import { mountAdminMatchIntro } from './adminMatchIntroView.mjs';
import { mountListingSeekMatches } from './adminSeekMatchView.mjs';
import { loadComplexes } from '../jamsilsari/js/complexData.mjs';
import { loadAllListingPages, mountAdminToday } from './adminToday.mjs';
import { mountAdminOwnerCheck, ownerFreshness, ownerPriceFields } from './adminOwnerCheck.mjs';
import { mountAdminNav, mountSimpleScreen } from './adminNav.mjs';
import { mountMemberOffices } from './adminMemberOffices.mjs';
import { resolveLotteRealListingChannelState, resolveLotteRealListingChannelStates } from './services/listingSeparation.mjs';
import { DELETED_LISTINGS, LISTING_VISIBILITIES, filterAdminListings, formatAdminListingPrice, formatStoredManwon, listingVisibility, priceFieldVisibility } from './adminListingPresentation.mjs';
import { attachListingNumbers,listingNumberLabel } from './utils/listingNumber.mjs';
import { hasUnsavedListingChanges, listingFormSnapshot, validateListingFields } from './adminFormState.mjs';
import { mountListingPaste } from './adminListingPaste.mjs';
import { publicationFieldErrors, publicationPayload } from './adminPublicationForm.mjs';
import { canonicalListingValues, channelEligibility, latestPublication, publicationPriceValues } from './unifiedListingEditor.mjs';
import { mountAdminHelp } from './adminHelp.mjs';
import { parseAdminDeepLink, rememberAdminDeepLink } from './adminDeepLinks.mjs';
import { mountListingSteps } from './adminListingSteps.mjs';
import { mountMoneyButtons, mountWizardChoices, mountWizardBuildingRegister, mountComplexPicker } from './adminListingWizard.mjs';
import { mountListingDraft } from './adminListingDraft.mjs';
import {buildingListingValues,takeBuildingTransfer} from './buildingTransfer.mjs';
import {lookupBuildingRegister,markBuildingRegisterFields} from './buildingRegister.mjs';
import { renderListingImages } from './adminListingImages.mjs';
import { matchComplex } from '../jamsilsari/js/complexData.mjs';
import { advertisingTermsValue, confirmationValues, inferAdvertisingChoice, inferConfirmationSource, localDateValue, needsVisitAnswer, SUCCESS_ACTION_LABELS } from './adminListingConfirmation.mjs';
import { LISTING_TABS, listingTab, applicablePriceFields, bindListingMenus, filterListingTab, listingCopyDraft, listingFacts, listingPhoto, listingPriceIssue, listingSearchText, listingTabCounts, openPriceDialog, verificationAgeDays } from './adminListingList.mjs';
import { fetchPublicMemberListings } from '../jamsilsari/js/publicMemberListings.mjs';
import { mountAdminDeals } from './adminDeals.mjs';

let platformAdmin;
let memberOffices;
let platformApi;
let platformRequest = null;
let jointLedger;
let visitRequests;
let siteFeedback;
let importedBoard, importedSource;
let inquiryBoard;
let matchIntro;
let portalPosting;
let listingNotes, messengerDrafts;
let jointSource = null;
let dealsReview;

// ============================================
// DOM 요소 참조
// ============================================

const serviceStatusEl = document.querySelector('[data-service-status]');
let refreshToday;
let ownerCheck, editingOwnerAnswer;
let listingSteps;
const listingsTbody = document.querySelector('[data-admin-listings]');

const reportsTbody = document.querySelector('[data-admin-reports]');
let navigation;

// Property modal / form
const propertyModal = document.getElementById('unifiedListingEditor');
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


// ============================================
// 전역 상태 변수
// ============================================

/** @type {Array} 업로드된 이미지 배열 (미리보기 포함) */
let uploadedImages = [];

/** @type {Array<string>} 기존 이미지 URL 배열 (수정 시 사용) */
let existingImages = [];
let imageOrder = [];

/** @type {string|null} 현재 편집 중인 매물 ID */
let editingId = null;

/** @type {Object} 인증 객체 */
let currentAdmin = null;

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
let formChannel = 'jamsilsari';
let editingHistoryLoaded = false;
let publicationRetry = null;
let unconfirmedNewListing = null;

let activeListingTab = 'jamsilsari';
let savedListingId = '';
let listingMenusCleanup = null;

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
    const inquiryAccountId = currentAdmin.id;
    platformApi = createAdminPlatformApi(getSupabaseClient(), requirePlatformAdmin);
    inquiryBoard = mountAdminCustomers(document.querySelector('[data-inquiry-board]'),{
      inquiry:inquiryRows({client:getSupabaseClient(),accountId:inquiryAccountId,beforeWrite:async () => {
        if ((await requireCurrentAdmin()).id !== inquiryAccountId) throw new Error('Account changed');
      },onChanged:() => refreshToday?.()}),
      seek:seekRows(platformApi,{loadListings:loadSeekListings,loadFacts:loadSeekListingFacts,onChanged:() => {
        refreshToday?.('seeks');refreshToday?.('checkpoints');
      }}),
    });
    siteFeedback = mountAdminFeedback(document.querySelector('[data-admin-feedback]'),platformApi,{
      onChanged:() => refreshToday?.('feedback'),
    });
    const draftPhoto = async path => {
      const { data, error } = await getSupabaseClient().storage.from('admin-intake-images').download(path);
      if (error) throw error;
      return data;
    };
    messengerDrafts = mountMessengerDrafts(document.querySelector('[data-messenger-drafts]'),{
      rpc:platformApi.rpc,
      download:draftPhoto,
      onChanged:() => { if (cachedAdminListings) renderListingTabs(cachedAdminListings); },
      onOpen:(row,text) => openMessengerDraft(row,text,draftPhoto),
    });
    importedBoard = mountAdminImportedListings(document.querySelector('[data-imported-panel]'),platformApi,{
      onOpen:row => openModal(null,'jamsilsari',null,null,null,false,row).catch(error => {
        console.error('가져온 매물 열기 실패', error);
        closeModal(true);
        window.alert('매물 입력 화면을 열지 못했습니다. 새로고침한 뒤 다시 눌러 주세요.');
      }),
      async onOpenPosted(id) {
        try {
          const item = (await getAdminListings(true)).find(row => row.id === id);
          if (!item) throw new Error();
          location.hash = '#properties';
          await openModal(item);
        } catch { window.alert('우리 매물에서 다시 열어 주세요.'); }
      },
      lookup:payload => lookupBuildingRegister(getSupabaseClient(),payload),
      onChanged:() => { refreshToday?.('imported'); refreshToday?.('importedDue'); void refreshImportedRows(); },
    });
    visitRequests = mountAdminVisits(document.querySelector('[data-admin-visits]'),platformApi,{
      onChanged:() => refreshToday?.('visits'),
      async onListing(row) {
        history.pushState(null,'','#properties');
        activateSection('properties');
        listingSearch.value = row.listing_number || row.listing_id;
        listingVisibilityFilter.value = '';
        listingAgeFilter.value = '';
        eligibleListingFilter = false;
        activeListingTab = 'jamsilsari';
        await loadListingsAdmin();
        listingSearch.focus();
      },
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
      onRequestSaved: () => refreshToday?.('checkpoints'),
    });
    memberOffices = mountMemberOffices({ client: getSupabaseClient(), requireAdmin: requirePlatformAdmin, onJoinChanged:() => {
      refreshToday?.('officeJoins');refreshToday?.('officeJoinsForget');
    } });
    simpleScreen = mountSimpleScreen();
    navigation = mountAdminNav(document.querySelector('[data-admin-navigation]'), {dashboard:true,onLogout:logout,onAddListing:startNewListing});
    dealsReview = mountAdminDeals(document.getElementById('deals-section'),platformApi);
    jointLedger = mountAdminJointLedger({
      root: document.getElementById('properties-section'), client: getSupabaseClient(),
      onLoad: () => { if (cachedAdminListings) loadListingsAdmin(); },
      onPrefill: row => openModal(null, 'lotte', row),
      async onOpenListing(id, row) {
        try {
          const item = (await getAdminListings(true)).find(entry => entry.id === id);
          if (!item) throw new Error();
          if (document.getElementById('properties-section').classList.contains('active')) await openModal(item, 'lotte', row);
        } catch { window.alert('연결된 매물을 불러오지 못했습니다. 우리 매물 목록을 확인해 주세요.'); }
      },
    });
    mountAdminHelp({root: document, firstVisit: true});
    listingNotes = mountListingNotes({rpc:platformApi.rpc});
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
      feedbackCount:() => platformApi.rpc('pf_admin_feedback_unread_count'),
      checkpoints:() => platformApi.rpc('pf_admin_request_checkpoint_queue'),
      visitCounts:() => platformApi.rpc('pf_admin_visit_today'),
      officeJoinCount:async (finished = false) => (await platformApi.list(async client => {
        const {data,error} = await client.rpc('pf_admin_list_office_joins',{p_count_only:true,...(finished ? {p_finished_only:true} : {})});
        return {data:{count:data},error};
      })).count,
      siteMarks:() => platformApi.rpc('pf_admin_site_marks',{}),
      importedCount:async () => { const [ads] = await Promise.all([importedBoard.countWaiting(),messengerDrafts.refresh()]); return ads + messengerDrafts.count(); },
      onImportedWaiting:() => importedBoard.activate('','waiting'),
      importedDue:importedBoard.countDue,
      onImportedDue:() => { importedBoard.activate('','open_ad_due'); void importedBoard.refresh('',false); },
      jointReviews: () => platformApi.rpc('pf_admin_joint_list'),
      onJointReview: () => { listingSearch.value = ''; jointLedger.showReviews(); },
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
        activeListingTab = filter.tab || (filter.ageDays ? 'due' : 'jamsilsari');
        loadListingsAdmin();
      },
      onInquiryFilter(status) {
        inquiryBoard.activate('',status);
      },
      onTaskCount: (key, count) => navigation.setPendingCount(key, count),
    });
    refreshToday();
    bindNav();
    bindModal();
    bindPropertyForm();
    bindUnifiedListingEditor();
    void requirePlatformAdmin().then(user => {
      const transfer = takeBuildingTransfer('admin',user.id);
      if (transfer) return openModal(null,'',null,null,buildingListingValues(transfer,'address'),false,null,true);
    }).catch(() => {});
    syncListingVisibilityFilter();
    bindListingTabs();
    listingSearch?.addEventListener('input', () => loadListingsAdmin());
    listingVisibilityFilter?.addEventListener('change', () => {
      eligibleListingFilter = false;
      if (listingVisibilityFilter.value === DELETED_LISTINGS) listingAgeFilter.value = '';
      loadListingsAdmin();
    });
    listingAgeFilter?.addEventListener('change', () => loadListingsAdmin());

    bindAvailabilityPanel();
    loadListingsAdmin();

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
// Show a tab once it holds any record, handled or not. If that cannot be read, show it.
async function refreshUsedScreens() {
  const any = async (name,args) => {
    // Only the id of one row: no names or phone numbers are needed here.
    const rows = await platformApi.list(client => client.rpc(name,args).select('id').limit(1));
    return !Array.isArray(rows) || rows.length > 0;
  };
  const mark = (keys,checks) => Promise.allSettled(checks).then(results => {
    const value = results.some(result => result.status === 'rejected' || result.value);
    for (const key of keys) navigation.setUsed(key,value);
  });
  await Promise.all([
    mark(['pf-requests'],[any('admin_list_listing_requests',{status_filter:null})]),
    mark(['match-intros'],[any('pf_admin_list_seeks',{p_status:null,p_offset:0,p_id:null}),platformApi.rpc('pf_admin_list_visits',{p_offset:0}).then(rows => !Array.isArray(rows) || rows.length > 0)]),
  ]);
}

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
  if (['dashboard','properties','inquiries'].includes(section)) void refreshUsedScreens();
  if (section === 'properties') openPropertiesList();
  if (section === 'deals') dealsReview?.activate();
  else dealsReview?.deactivate();
  if (section === 'inquiries') {
    const link = parseAdminDeepLink(location.hash);
    const onlySeeks = link?.kind === 'seek-request' && !link.id;
    // The filter is applied once; coming back from a detail keeps what the person was looking at.
    if (onlySeeks) window.history.replaceState(null,'','#site-inquiries');
    inquiryBoard?.activate(link?.id,onlySeeks ? 'seek' : undefined);
    void visitRequests?.();
  }
  if (section === 'site-feedback') siteFeedback?.activate(parseAdminDeepLink(location.hash)?.id);
  if (section === 'match-intros') matchIntro?.activate();
  else matchIntro?.clear();
  if (!['pf-intake','pf-contracts'].includes(section)) platformAdmin?.activate(section);
  const showFinished = section === 'pf-offices' && location.hash === '#office-joins-forget';
  memberOffices?.activate(section,{showJoins:showFinished || (section === 'pf-offices' && location.hash === '#office-joins'),showFinished});
  return true;
}

let simpleScreen = false;
function activateSectionFromHash() {
  const deepLink = parseAdminDeepLink(window.location.hash);
  if (deepLink) {
    if (deepLink.kind === 'listing-request') platformAdmin?.selectRequest(deepLink.id);
    activateSection(deepLink.section);

    if (deepLink.section === 'member-withdrawals') loadMemberWithdrawals(deepLink.id);
    if (['listings','new-listing'].includes(deepLink.kind)) window.history.replaceState(null, '', '#properties');
    // On the first load the form is made ready after this runs.
    if (deepLink.kind === 'new-listing') {
      backToOffice = simpleScreen;
      setTimeout(startNewListing);
    }
    return;
  }
  const requestedHash = window.location.hash.replace(/^#/, '') || 'dashboard';
  const requested = requestedHash === 'pf-listings' ? 'properties' : requestedHash;
  if (requestedHash === 'pf-listings') window.history.replaceState(null, '', '#properties');
  const notice = document.querySelector('[data-legacy-section-notice]');
  notice.hidden = true;
  if (requestedHash === 'joint-listings') {
    // 공동중개 is one of the lists inside 우리 매물.
    window.history.replaceState(null, '', '#properties');
    activateSection('properties');
    openJointTab();
    return;
  }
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
      if (section === 'inquiries') inquiryBoard?.activate('', '');
      if (window.location.hash === `#${section}`) {
        activateSection(section);
      } else {
        window.location.hash = section;
      }
    });
  });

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
function openJointTab() {
  activeListingTab = 'joint';
  eligibleListingFilter = false;
  listingSearch.value = listingVisibilityFilter.value = listingAgeFilter.value = '';
  return loadListingsAdmin();
}

// Returns how many 공동중개 rows are on screen for the current tab and search.
function syncJointList() {
  const host = document.querySelector('[data-admin-joint-ledger]');
  if (!host || !jointLedger) return 0;
  const query = activeListingTab === 'deleted' ? '' : listingSearch?.value.trim();
  const count = jointLedger.search(query);
  host.hidden = query ? !count : activeListingTab !== 'joint';
  return host.hidden ? 0 : count;
}

// Imported ads keep their own address, so alerts, 뒤로 가기 and each ad's link still work.
const IMPORTED_HASH = '#imported-listings';
let importedRows = [], importedQuery = '';

function openPropertiesList() {
  const link = parseAdminDeepLink(location.hash);
  const before = activeListingTab;
  if (link?.kind === 'imported-listings') {
    activeListingTab = 'imported';
    eligibleListingFilter = false;
    listingSearch.value = listingVisibilityFilter.value = listingAgeFilter.value = '';
  } else if (before === 'imported') activeListingTab = 'jamsilsari';
  syncImportedList();
  if (activeListingTab !== before) void loadListingsAdmin();
  if (activeListingTab === 'imported') {
    if (importedQuery) importedBoard?.activate('', '', importedQuery);
    else importedBoard?.activate(link.id);
  }
  importedQuery = '';
  jointLedger?.load();
  void refreshImportedRows();
}

// The bot's words and photos go through the same paste box and photo reader as anything typed by hand.
async function openMessengerDraft(row, text, download) {
  const {files,failed,left} = await draftPhotoFiles(row.paths,download);
  await openModal(null,'jamsilsari',null,null,null,false,null,false,row);
  if (importedSource?.id !== row.id) return;
  if (files.length) await onImagesSelected({target:{files,value:''}});
  const missing = failed + left + Number(row.missed || 0);
  if (missing) setPropertyFormMessage(`사진 ${missing}장은 옮기지 못했습니다. 필요하면 사진 칸에서 직접 넣어 주세요.`,'info');
  if (!text) return;
  const field = propertyForm.elements.namedItem('pasteText');
  field.value = text.slice(0,4000);
  propertyForm.querySelector('[data-fill-listing-text]').click();
}

async function refreshImportedRows() {
  void messengerDrafts?.refresh();
  // Without the list the tab stays as it was; 오늘 할 일 reports the failure.
  const rows = await importedBoard?.openRows().catch(() => null);
  if (!rows) return;
  importedRows = rows;
  if (cachedAdminListings) { renderListingTabs(cachedAdminListings); syncImportedList(); }
}

function syncImportedList() {
  const open = activeListingTab === 'imported';
  document.querySelector('[data-imported-panel]').hidden = !open;
  document.querySelector('[data-listing-search]').hidden = open;
  const query = open ? '' : listingSearch.value.trim();
  const found = query ? importedRows.filter(({facts}) => listingSearchText(facts).includes(query.toLocaleLowerCase('ko-KR'))).length : 0;
  const more = document.querySelector('[data-imported-found]');
  more.hidden = !found;
  more.textContent = `올리기 전 매물에서 ${found}건 보기`;
}

function bindListingTabs() {
  const tabs = document.querySelector('[data-listing-tabs]');
  if (!tabs) return;
  tabs.addEventListener('click', event => {
    const button = event.target.closest('button[data-listing-tab]');
    if (!button) return;
    if (button.dataset.listingTab === 'imported') { location.hash = IMPORTED_HASH; return; }
    if (location.hash.startsWith(IMPORTED_HASH)) history.replaceState(null,'','#properties');
    activeListingTab = button.dataset.listingTab;
    eligibleListingFilter = false;
    listingVisibilityFilter.value = activeListingTab === 'deleted' ? DELETED_LISTINGS : activeListingTab === 'closed' ? '거래 완료' : '';
    listingAgeFilter.value = '';
    loadListingsAdmin();
  });
  document.querySelector('[data-imported-found]').addEventListener('click', () => {
    importedQuery = listingSearch.value.trim();
    location.hash = IMPORTED_HASH;
  });
  document.querySelector('[data-listing-due]').addEventListener('click', () => {
    activeListingTab = activeListingTab === 'due' ? 'jamsilsari' : 'due';
    eligibleListingFilter = false;
    listingVisibilityFilter.value = '';
    listingAgeFilter.value = '';
    listingSearch.value = '';
    loadListingsAdmin();
  });
  tabs.addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    const buttons = [...tabs.querySelectorAll('[role="tab"]')];
    const current = buttons.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
    buttons[next].click();
  });
}

function renderListingTabs(rows) {
  const tabs = document.querySelector('[data-listing-tabs]');
  if (!tabs) return;
  const counts = {...listingTabCounts(rows),joint:jointLedger?.count() || 0,imported:importedRows.filter(row => row.status === 'waiting').length + (messengerDrafts?.count() || 0)};
  // A tab that only matters when something is wrong stays out of the way until then.
  tabs.replaceChildren(...LISTING_TABS.filter(tab => !tab.optional || counts[tab.key] || (tab.key === 'imported' && importedRows.length) || activeListingTab === tab.key).map(tab => {
    const button = createAdminButton(`${tab.label} ${counts[tab.key]}`, '');
    button.dataset.listingTab = tab.key;
    button.setAttribute('role','tab');
    button.setAttribute('aria-selected',String(activeListingTab === tab.key));
    button.tabIndex = activeListingTab === tab.key ? 0 : -1;
    return button;
  }));
  const current = LISTING_TABS.find(tab => tab.key === activeListingTab);
  const help = document.querySelector('[data-listing-place-help]');
  help.replaceChildren(current ? current.help : '확인한 지 30일이 지난 매물입니다. 집주인에게 물어보고 아직 있으면 [아직 있음]을 눌러 주세요.');
  if (current?.href) help.append(' ',Object.assign(document.createElement('a'),{href:current.href,target:'_blank',rel:'noopener',textContent:'손님 화면 열기'}));
  const due = document.querySelector('[data-listing-due]');
  due.hidden = ['joint','imported'].includes(activeListingTab) || (!counts.due && activeListingTab !== 'due');
  due.textContent = activeListingTab === 'due' ? '전체 매물로 돌아가기' : `확인할 때 된 매물 ${counts.due}건 보기`;
  due.setAttribute('aria-pressed',String(activeListingTab === 'due'));
}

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
    const [rows,ownerState,jointRows] = await Promise.all([loadAllListingPages(listListingsAdmin, 1000),ownerCheck?.load().catch(() => null),
      platformApi?.rpc('pf_admin_joint_list').catch(() => [])]);
    const jointIds = new Set((Array.isArray(jointRows) ? jointRows : []).map(row => row.listing_id).filter(Boolean));
    const client = getSupabaseClient();
    const [states,numbered] = await Promise.all([resolveLotteRealListingChannelStates(client,rows),attachListingNumbers(client,rows,{admin:true})]);
    const ownerRows = new Map(ownerState?.listings.map(row => [row.listing_id,row]));
    const decorated = numbered.map((item,index) => ({...ownerFreshness(item,ownerRows.get(item.id)),staffVerifiedAt:item.last_verified_at,visibility:listingVisibility(item,states[index]),joint:jointIds.has(item.id),ownerCheckState:ownerState ? ownerRows.get(item.id) || {} : null}));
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
    lotte: own.value.filter(row => listingTab(row) === 'building').length,
    jamsilsari: partners.status === 'fulfilled' ? own.value.filter(row => row.visibility === '잠실살이').length + partners.value.length : null,
  };
}

const listingStatusWrites = new Set();
const uncertainListingStatus = new Map();

async function saveListingStatus({button,item,action,question,write,matches,isCurrent,canUnlock = isCurrent,notify,afterSave}) {
  const key = `${item.id}:${action}`;
  if (button.disabled || listingStatusWrites.has(key) || !isCurrent()) return;
  if (question && !window.confirm(question)) return;
  listingStatusWrites.add(key);
  button.disabled = true;
  const read = async check => {
    const row = (await getAdminListings(true)).find(row => row.id === item.id);
    if (!row || row.admin_deleted_at) throw new Error('Listing unavailable');
    return check(row);
  };
  try {
    let saved = false;
    const pending = uncertainListingStatus.get(key);
    if (pending) {
      saved = await read(pending);
      uncertainListingStatus.delete(key);
    }
    if (!saved) {
      if (!isCurrent()) return;
      await refreshAdminSession();
      if (!isCurrent()) return;
      uncertainListingStatus.set(key,matches);
      try {
        await write();
        saved = true;
        cachedAdminListings = null;
      } catch {
        saved = await read(matches);
      }
      uncertainListingStatus.delete(key);
    }
    if (!isCurrent()) return;
    if (saved) await afterSave();
    else notify('목록에서 상태가 그대로인 것을 확인했습니다. 다시 눌러 주세요.');
  } catch {
    if (isCurrent()) notify('저장됐는지 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.');
  } finally {
    listingStatusWrites.delete(key);
    if (canUnlock()) button.disabled = false;
  }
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

async function saveLotteQuickPrice(item, values, isOpen) {
  await requireCurrentAdmin();
  const current = (await getAdminListings(true)).find(row => row.id === item.id);
  if (current?.visibility !== '롯데부동산' || current.property_type !== item.property_type ||
      !['매매','전세','월세'].includes(current.property_type)) throw new Error('Listing changed');
  const monthly = current.property_type === '월세';
  const patch = monthly ? {price:Number(values.monthlyRent),deposit:Number(values.deposit),monthlyRent:Number(values.monthlyRent)} :
    {price:Number(values.price),deposit:current.deposit,monthlyRent:current.monthly_rent};
  if (!(patch.price > 0) || !Number.isFinite(patch.price) || (monthly && (!Number.isFinite(patch.deposit) || patch.deposit < 0))) throw new Error('Invalid price');
  const matches = row => row?.visibility === '롯데부동산' && row.property_type === item.property_type &&
    row.price === patch.price && (!monthly || (row.deposit === patch.deposit && row.monthly_rent === patch.monthlyRent));
  if (!isOpen()) return;
  if (!matches(current)) {
    if (!['price','deposit','monthly_rent'].every(key => current[key] === item[key])) throw new Error('Listing changed');
    try { await updateListing(item.id,{...patch,currency:current.currency}); }
    catch { /* Read back before asking the employee to try again. */ }
  }
  const saved = (await getAdminListings(true)).find(row => row.id === item.id);
  if (!matches(saved)) throw new Error('Readback mismatch');
  if (isOpen()) await loadListingsAdmin();
  if (!isOpen()) return;
  const status = document.querySelector('[data-listing-list-status]');
  status.textContent = '가격을 바꿨습니다.';
  status.focus();
}

async function loadListingsAdmin(force = false, isCurrent = () => true) {
  if (!listingsTbody) return;
  const status = document.querySelector('[data-listing-list-status]');
  syncJointList();
  syncImportedList();
  if (force || !cachedAdminListings) {
    listingsTbody.replaceChildren();
    status.textContent = '불러오는 중...';
  }
  const request = getAdminListings(force);
  const generation = listingsLoadGeneration;
  try {
    const decorated = await request;
    if (generation !== listingsLoadGeneration) return;
    if (!isCurrent()) return;
    const items = decorated;
    // Going back to the list opens the tab that holds the listing just saved.
    const saved = savedListingId && items.find(item => item.id === savedListingId);
    if (saved) {
      // Checking imported ads is a queue: after one is posted, stay with the next.
      if (activeListingTab !== 'imported') { activeListingTab = listingTab(saved); listingSearch.value = ''; }
      if (propertyModal.hidden) savedListingId = '';
    }
    syncListingVisibilityFilter(items.some(item => Object.hasOwn(item,'admin_deleted_at')));
    listingAgeFilter.disabled = listingVisibilityFilter.value === DELETED_LISTINGS;
    renderListingTabs(items);
    const jointShown = syncJointList();
    listingMenusCleanup?.();
    listingMenusCleanup = null;
    if (activeListingTab === 'imported' || (activeListingTab === 'joint' && !listingSearch.value.trim())) {
      listingsTbody.replaceChildren();
      status.textContent = '';
      return true;
    }
    if (items.length === 0 && !jointShown) {
      listingsTbody.replaceChildren();
      status.textContent = '아직 올린 매물이 없습니다.';
      return true;
    }
    const filtered = filterAdminListings(decorated, {query:listingSearch?.value,visibility:listingVisibilityFilter?.value,ageDays:listingAgeFilter?.value,eligibleOnly:eligibleListingFilter});
    // A search looks everywhere; the label on each result says where it is shown.
    const searching = Boolean(listingSearch?.value.trim()) && activeListingTab !== 'deleted';
    const shown = searching ? filtered.filter(item => listingTab(item) !== 'joint') : filterListingTab(filtered, activeListingTab);
    if (!shown.length) {
      listingsTbody.replaceChildren();
      if (jointShown) { status.textContent = `모든 매물에서 ${jointShown}건 찾았습니다.`; return true; }
      status.textContent = listingSearch.value ? '검색 결과가 없습니다.' : '여기에 해당하는 매물이 없습니다.';
      return true;
    }
    status.textContent = searching ? `모든 매물에서 ${shown.length + jointShown}건 찾았습니다.` : `${shown.length}건`;
    listingsTbody.replaceChildren();
    const stale = new Set(filterAdminListings(shown,{ageDays:30}));
    void listingNotes?.refresh();
    shown.forEach((item) => {
      const card = document.createElement('li');
      card.className = 'admin-listing-card';
      const detail = document.createElement('div');
      detail.className = 'admin-listing-detail';
      const text = (tag, value, className = '') => Object.assign(document.createElement(tag),{textContent:value,className});
      const photoData = listingPhoto(item);
      const photo = document.createElement('div');
      photo.className = `admin-listing-photo${photoData.src ? '' : ' admin-listing-photo--none'}`;
      if (photoData.src) {
        const image = document.createElement('img');
        image.src = photoData.src;
        image.alt = '';
        image.loading = 'lazy';
        photo.append(image);
      } else photo.textContent = photoData.label;
      const age = verificationAgeDays(item);
      const state = item.admin_deleted_at ? '삭제함' : item.closed_at ? '거래 완료' : ['롯데부동산','잠실살이'].includes(item.visibility) ? `${age === null ? '아직 확인 안 함' : age === 0 ? '오늘 확인' : `${age}일 전 확인`}` : '공개 상태를 불러오지 못했어요.';
      const issue = listingPriceIssue(item);
      const place = LISTING_TABS.find(tab => tab.key === listingTab(item));
      detail.append(
        text('span',place.pill,`admin-listing-pill admin-listing-pill--${place.tone}`),
        text('strong',formatAdminListingPrice(item),'admin-listing-price'),
        ...(listingNumberLabel(item) ? [text('p',listingNumberLabel(item),'listing-number')] : []),
        text('h2',[item.title || '이름 없는 매물',listingFacts(item)].filter(Boolean).join(', ')),
        text('p',item.address || '주소 없음'),
        text('p',state,`admin-listing-state${stale.has(item) ? ' admin-listing-state--due' : ''}`),
      );
      if (issue && !item.closed_at && !item.admin_deleted_at) detail.append(text('p','가격을 확인해 주세요.','admin-listing-price-warning'));
      if (listingNotes && !item.admin_deleted_at) detail.append(listingNotes.button(item));
      const actions = document.createElement('div');
      actions.className = 'admin-listing-actions';
      if (item.admin_deleted_at) {
        actions.append(listingRemovalButton(item,status));
        card.append(photo,detail,actions);
        listingsTbody.append(card);
        return;
      }
      const edit = createAdminButton('수정','admin-btn admin-btn--ghost',{edit:item.id});
      const more = document.createElement('details');
      more.dataset.listingMenu = '';
      const menu = document.createElement('div');
      menu.className = 'admin-listing-menu';
      more.append(text('summary','더보기'),menu);
      const price = createAdminButton('가격 바꾸기','admin-btn admin-btn--ghost',{price:item.id});
      const close = createAdminButton(item.closed_at ? '다시 공개' : '거래 완료','admin-btn admin-btn--ghost',{close:item.id,closed:String(Boolean(item.closed_at))});
      // One main action per card; a listing due for a check also needs its second answer.
      const main = place.key === 'hidden' ? [createAdminButton('잠실살이에 올리기','admin-primary',{publishListing:item.id})]
        : stale.has(item) ? [createAdminButton('아직 있음','admin-primary',{confirm:item.id}),close]
        : item.closed_at ? [close] : [edit];
      actions.append(...main);
      menu.append(...[edit,...(item.closed_at ? [] : [price]),close].filter(control => !main.includes(control)));
      menu.append(document.createElement('hr'));
      const publicLink = document.createElement('a');
      publicLink.className = 'admin-btn admin-btn--ghost';
      publicLink.textContent = '손님 화면 보기';
      publicLink.href = item.visibility === '잠실살이' ? `../jamsilsari/listing.html?id=${encodeURIComponent(item.id)}` : `../listing-detail.html?id=${encodeURIComponent(item.id)}`;
      publicLink.target = '_blank';
      publicLink.rel = 'noopener';
      menu.append(publicLink);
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
      seekMatch.trigger.textContent = '맞는 손님 보기';
      menu.append(seekMatch.trigger);
      menu.append(document.createElement('hr'));
      const portalButton = createAdminButton('다른 곳에도 올리기','admin-btn admin-btn--ghost');
      portalButton.addEventListener('click', () => portalPosting.open(item));
      menu.append(portalButton);
      if (item.ownerCheckState && ['롯데부동산','잠실살이'].includes(item.visibility)) menu.append(ownerCheck.linkButton(item,item.ownerCheckState));
      menu.append(createAdminButton('입주 일정','admin-btn admin-btn--ghost',{schedule:item.id}));
      menu.append(createAdminButton('복사해서 새 매물 만들기','admin-btn admin-btn--ghost',{copy:item.id}));
      if (item.visibility === '잠실살이' || Object.hasOwn(item,'admin_deleted_at')) menu.append(document.createElement('hr'));
      if (item.visibility === '잠실살이') {
        const unlist = createAdminButton('잠실살이에서 내리기','admin-btn admin-btn--ghost');
        unlist.addEventListener('click',async () => {
          if (!window.confirm('잠실살이에서 내리면 손님 목록에서 사라집니다. 내릴까요?')) return;
          unlist.disabled = true;
          try {
            await platformApi.rpc('admin_unlist_from_platform',{listing_id:item.id,reason:'잠실살이에서 내림'});
            await loadListingsAdmin(true);
          } catch {
            await loadListingsAdmin(true);
            status.textContent = '잠실살이에서 내렸는지 확인하지 못했습니다. 목록에서 보이는 곳을 확인해 주세요.';
          }
        });
        menu.append(unlist);
      }
      if (Object.hasOwn(item,'admin_deleted_at')) menu.append(listingRemovalButton(item,status));
      actions.append(more);
      card.append(photo,detail,actions,seekMatch.panel);
      listingsTbody.append(card);
    });
    listingMenusCleanup = bindListingMenus(listingsTbody);

    listingsTbody.querySelectorAll('[data-confirm], [data-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        const confirming = btn.hasAttribute('data-confirm');
        const item = shown.find(row => String(row.id) === (confirming ? btn.dataset.confirm : btn.dataset.close));
        if (!item) return;
        const closing = btn.dataset.closed !== 'true';
        const context = propertyFormContext.capture(editingId);
        const url = location.hash;
        const sameScreen = () => url === location.hash && propertyModal.hidden &&
          propertyFormContext.isCurrent(context,editingId);
        const isCurrent = () => sameScreen() && btn.isConnected;
        const notify = message => {
          status.textContent = message;
          const menu = btn.closest('details');
          if (menu) menu.open = true;
        };
        return saveListingStatus({button:btn,item,action:confirming ? 'confirm' : closing ? 'close' : 'reopen',
          question:!confirming && closing ? `「${item.title || '이 매물'}」을 거래 완료로 바꿀까요? 사이트에서 바로 내려갑니다. 기록은 [거래 완료]에 남고, 잘못 눌렀으면 거기서 다시 공개할 수 있습니다.` : '',
          write:() => confirming ? confirmListingAvailable(item.id) : setListingClosed(item.id,closing),
          matches:confirming ? row => staffVerificationChanged(row,item.staffVerifiedAt) : row => {
            if (!Object.hasOwn(row,'closed_at')) throw new Error('Listing status unavailable');
            return Boolean(row.closed_at) === closing;
          },
          isCurrent,canUnlock:() => btn.isConnected,notify,
          async afterSave() {
            try { await getAdminListings(); }
            catch {
              if (isCurrent()) notify('저장했습니다. 목록을 불러오지 못했습니다.');
              return;
            }
            if (isCurrent() && await loadListingsAdmin(false,isCurrent) && sameScreen()) {
              status.textContent = confirming ? '거래 가능 여부를 확인했습니다.' : closing ? '거래 완료로 바꿨습니다.' : '다시 공개했습니다.';
              status.focus();
            }
          },
        });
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

    listingsTbody.querySelectorAll('[data-price]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = shown.find(row => String(row.id) === btn.dataset.price);
        if (!item) return;
        if (item.visibility === '잠실살이') {
          void openModal(item,'',null,null,null,false,null,false,null,true);
          return;
        }
        openPriceDialog(item,{
          onContinue: values => openModal(item,'',null,null,values),
          onSave: item.visibility === '롯데부동산' && ['매매','전세','월세'].includes(item.property_type) ? (values,isOpen) => saveLotteQuickPrice(item,values,isOpen) : undefined,
        });
      });
    });

    listingsTbody.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = shown.find(row => String(row.id) === btn.dataset.copy);
        if (item) openModal(null,'',null,null,listingCopyDraft(item));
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
    if (generation !== listingsLoadGeneration || !isCurrent()) return;
    cachedAdminListings = null;
    listingsTbody.replaceChildren();
    status.textContent = '매물을 불러오지 못했습니다. 이전 목록은 표시하지 않습니다.';
    const retry = createAdminButton('다시 불러오기', 'admin-btn admin-btn--ghost');
    retry.addEventListener('click', () => loadListingsAdmin(true));
    status.append(document.createElement('br'), retry);
    return false;
  }
}

let withdrawalLoad = 0;
async function loadMemberWithdrawals(targetWithdrawalId = '') {
  const root = document.querySelector('[data-member-withdrawals]');
  if (!root) return;
  const load = ++withdrawalLoad;
  const url = location.hash;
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
    if (load !== withdrawalLoad || location.hash !== url) return;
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
    if (load !== withdrawalLoad || location.hash !== url) return;
    const retry = createAdminButton('다시 불러오기', 'admin-btn admin-btn--ghost');
    retry.addEventListener('click', () => loadMemberWithdrawals(targetWithdrawalId));
    const message = document.createElement('p');
    message.setAttribute('role', 'status');
    message.textContent = '회원 탈퇴 요청을 불러오지 못했습니다.';
    root.replaceChildren(message, retry);
  } finally {
    if (load === withdrawalLoad) root.removeAttribute('aria-busy');
  }
}
// ============================================
// 매물 모달 관련
// ============================================

// Someone who came from the 사무소 화면 only to post a home goes straight back there.
let backToOffice = false;
function leaveModal(force = false) {
  if (closeModal(force) !== false && backToOffice) window.location.href = '../jamsilsari/office.html';
}

function startNewListing() {
  // Pressing the button while already writing a listing must not start over.
  if (propertyModal?.classList.contains('active')) return;
  window.history.replaceState(null, '', '#properties');
  activateSection('properties');
  openModal();
}

/**
 * 매물 모달 관련 이벤트를 바인딩합니다.
 * - 모달 열기/닫기
 * - 거래 유형에 따른 보증금 필드 표시/숨김
 * - 이미지 선택 이벤트
 */
function bindModal() {
  if (closeModalBtn) closeModalBtn.addEventListener('click', () => leaveModal());
  if (cancelModalBtn) cancelModalBtn.addEventListener('click', () => leaveModal());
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

let wizardChoices, complexPicker, listingDraft;
let automaticTitle = '', titleEdited = false;

function bindUnifiedListingEditor() {
  if (!propertyForm) return;
  listingSteps = mountListingSteps(propertyForm);
  wizardChoices = mountWizardChoices(propertyForm);
  mountMoneyButtons(propertyForm);
  mountWizardBuildingRegister(propertyForm, async () => {
    await requirePlatformAdmin();
    return getSupabaseClient();
  });
  complexPicker = mountComplexPicker(propertyForm, {
    setAreas: wizardChoices.areas,
    changed: () => { syncUnifiedListingEditor(); listingDraft?.save(); },
    async loadFacts(complex,catalog) {
      const rows = (await getAdminListings()).filter(row => row.visibility === '잠실살이' && matchComplex({title:row.title,legal_display:{location:row.address}},catalog)?.slug === complex.slug);
      for (const row of rows.slice(0,5)) {
        const record = latestPublication(await platformApi.rpc('admin_list_listing_verifications',{listing_id:row.id}),row.id);
        if (record?.legal_display) return record.legal_display;
      }
    },
  });
  listingDraft = mountListingDraft(propertyForm, {
    getStep: listingSteps.current,
    restore({values,step}) {
      applyListingPrefill(values);
      syncUnifiedListingEditor();
      complexPicker.infer();
      listingSteps.show(step,true);
    },
  });
  propertyForm.elements.namedItem('address').addEventListener('change', () => complexPicker.infer());
  propertyForm.elements.namedItem('title').addEventListener('input', () => { titleEdited = true; });
  propertyForm.querySelector('[data-listing-direct]').onclick = () => listingSteps.show(1,true);
  propertyForm.querySelector('[data-listing-copy]').onclick = openListingCopyPicker;
  propertyForm.querySelector('[data-listing-joint]').onclick = async () => {
    if (closeModal() === false) return;
    await openJointTab();
    jointLedger.openForm();
  };
  propertyForm.elements.namedItem('tier')?.addEventListener('change', renderTierChecks);
  mountListingPaste(propertyForm, {
    focusField: name => listingSteps.focusError({[name]: true}),
    refresh: () => {
      transactionTypeSelect?.dispatchEvent(new Event('change'));
      syncUnifiedListingEditor();
    },
    complete: () => { listingSteps.show(1,true); complexPicker.infer(); listingDraft.save(); },
  });
  const syncInput = event => {
    if (event.type === 'input' && event.target.name?.startsWith('choice_')) return;
    syncUnifiedListingEditor();
    listingDraft.save();
  };
  propertyForm.addEventListener('input', syncInput);
  propertyForm.addEventListener('change', syncInput);
  propertyForm.addEventListener('input', event => {
    const name = event.target.name;
    if (!name) return;
    const error = propertyForm.querySelector(`[data-field-error="${CSS.escape(name)}"]`);
    if (error) { error.hidden = true; error.textContent = ''; }
    for (const control of propertyForm.querySelectorAll(`[name="${CSS.escape(name)}"]`)) control.removeAttribute('aria-invalid');
  });
}

async function openListingCopyPicker() {
  const context = propertyFormContext.capture(editingId);
  const trigger = propertyForm.querySelector('[data-listing-copy]');
  trigger.disabled = true;
  try {
    const rows = await getAdminListings();
    if (!propertyFormContext.isCurrent(context,editingId)) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'admin-owner-dialog';
    dialog.setAttribute('aria-label','지난 매물 복사하기');
    const picker = document.createElement('select');
    picker.setAttribute('aria-label','복사할 매물');
    picker.append(new Option('복사할 매물을 고르세요',''),...rows.filter(row => row.title && !row.deleted_at).map(row => new Option(row.title,row.id)));
    const copy = createAdminButton('복사해서 새 매물 만들기','admin-primary');
    const cancel = createAdminButton('닫기','admin-btn');
    copy.onclick = () => {
      const row = rows.find(item => item.id === picker.value);
      if (!row) return picker.focus();
      dialog.close();
      if (closeModal()) openModal(null,'',null,null,listingCopyDraft(row));
    };
    cancel.onclick = () => dialog.close();
    dialog.addEventListener('close', () => { dialog.remove(); if (propertyModal.classList.contains('active') && listingSteps.current() === 0) trigger.focus(); },{once:true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.append(picker,copy,cancel);
    propertyModal.append(dialog);
    dialog.showModal();
  } catch { setPropertyFormMessage('지난 매물을 불러오지 못했어요. 다시 시도해 주세요.','error'); }
  finally { trigger.disabled = false; }
}

function syncUnifiedListingEditor() {
  const fields = propertyForm.elements;
  const channel = formChannel;
  const title = fields.namedItem('title');
  if (!editingId && !titleEdited && (!title.value || title.value === automaticTitle)) {
    const place = complexPicker.name() || fields.namedItem('address').value.trim().match(/[가-힣]+동(?=\s|$)/)?.[0];
    const tx = fields.namedItem('transactionType').value;
    const area = fields.namedItem('area').value;
    title.value = automaticTitle = place && tx ? `${place}${area ? ` 전용 ${area}㎡` : ''} ${tx}` : '';
  }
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
  wizardChoices.sync();
  syncConfirmationIntake();
  renderTierChecks();
  propertyForm.querySelector('[data-legal-house]').hidden = channel !== 'jamsilsari';
  const values = Object.fromEntries(new FormData(propertyForm));
  propertyForm.querySelector('[data-address-parts]').hidden = Boolean(!values.address || addressParts(values.address));
  propertyForm.querySelector('[data-listing-address-hint]').hidden = channel !== 'jamsilsari';
  const submit = propertyForm?.querySelector('[type="submit"]');
  if (submit && !editingId) submit.textContent = channel === 'jamsilsari' ? '잠실살이에 올리기' : '매물 저장';
  updateUnifiedRemainingCount();
  listingSteps.update({...values,...addressParts(values.address)});
}

function syncConfirmationIntake() {
  if (!propertyForm) return;
  const source = propertyForm.elements.namedItem('confirmation_source')?.value || '';
  const visit = propertyForm.querySelector('[data-confirmation-visit]');
  visit.hidden = !needsVisitAnswer(source);
  for (const radio of visit.querySelectorAll('input')) radio.disabled = visit.hidden;
  const visited = visit.hidden ? '' : propertyForm.elements.namedItem('confirmation_visited')?.value || '';
  const values = confirmationValues({source,visited});
  propertyForm.elements.namedItem('tier').value = values.tier;
  const delegationCheck = propertyForm.elements.namedItem('delegation_confirmed');
  propertyForm.elements.namedItem('authority').value = values.delegationRequired && !delegationCheck?.checked ? '' : values.authority;
  const delegation = propertyForm.querySelector('[data-delegation-confirm]');
  if (delegation) delegation.hidden = !values.delegationRequired;
  const advertisingChoice = propertyForm.elements.namedItem('advertising_choice')?.value || '';
  const custom = propertyForm.elements.namedItem('advertising_custom');
  const customWrap = propertyForm.querySelector('[data-advertising-custom]');
  if (customWrap) customWrap.hidden = advertisingChoice !== 'custom';
  propertyForm.elements.namedItem('advertising_terms').value = advertisingTermsValue(advertisingChoice,custom?.value);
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
    if (type === 'checkbox') wrap.append(input, ` ${label}`);
    else wrap.append(label,input);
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
  const names = ['title','transactionType','address'];
  if (!propertyForm.querySelector('[data-address-parts]').hidden) names.push('city','district');
  const tx = propertyForm.elements.namedItem('transactionType').value;
  if (['매매','전세','단기임대'].includes(tx)) names.push('price');
  if (tx === '월세') names.push('deposit','monthlyRent');
  if (formChannel === 'jamsilsari') {
    names.push('area','use','floor','total_floors',propertyForm.elements.namedItem('move_in_mode').value === 'date' ? 'move_in_date' : 'move_in_mode','rooms','baths','approved_on','parking','parking_basis','fee','fee_basis','direction','direction_basis','confirmation_source');
    const source = propertyForm.elements.namedItem('confirmation_source').value;
    if (source === 'delegate') names.push('delegation_confirmed');
    if (needsVisitAnswer(source)) names.push('confirmation_visited');
    names.push('intake_channel','requested_on','advertising_terms','office_verified');
    names.push(...[...propertyForm.querySelectorAll('[data-check-group]:not([hidden]) :is(input,select)')].map(control => control.name));
  }
  return names;
}

function updateUnifiedRemainingCount() {
  const missing = requiredUnifiedFields().filter(name => {
    const control = propertyForm?.elements.namedItem(name);
    return control?.type === 'checkbox' ? !control.checked : !String(control?.value || '').trim();
  });
  listingSteps.renderMissing(missing);
}

function updateMoneyReadouts() {
  for (const name of ['price','deposit','monthlyRent']) {
    const field = propertyForm?.elements.namedItem(name);
    const readout = propertyForm?.querySelector(`[data-money-readout="${name}"]`);
    if (readout) {
      const amount = formatStoredManwon(field?.value);
      const original = readout.dataset.originalPrice;
      readout.textContent = original === undefined ? amount
        : `현재 가격: ${formatStoredManwon(original) || '미입력'}${field.value !== original && amount ? `, 바꿀 가격: ${amount}` : ''}`;
    }
  }
}


/**
 * 로그아웃 버튼 이벤트를 바인딩합니다.
 * 로그아웃 성공 후 로그인 페이지로 리다이렉트합니다.
 */
async function logout() {
  listingDraft?.clear();
  platformAdmin?.activate('');
  memberOffices?.activate('');
  if (importedSource) closeModal(true);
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
function applyListingPrefill(values = {}) {
  const mapped = {...values,
    transactionType:values.transactionType ?? values.property_type,
    monthlyRent:values.monthlyRent ?? values.monthly_rent,
  };
  for (const [name,value] of Object.entries(mapped)) {
    const control = propertyForm.elements.namedItem(name);
    if (control && value !== undefined && value !== null) control.value = String(value);
  }
  transactionTypeSelect?.dispatchEvent(new Event('change'));
  updateMoneyReadouts();
}

async function openModal(item, requestedChannel = '', fromJoint = null, ownerAnswer = null, prefill = null, fromRequest = false, fromImport = null, fromRegister = false, fromDraft = null, focusPrice = false) {
  if ((fromJoint || fromImport || fromDraft || importedSource) && propertyModal.classList.contains('active') && !closeModal()) return;
  const importedDraft = fromImport && importedListingPrefill(fromImport);
  if (importedDraft) prefill = importedDraft.values;
  listingDraft.close();
  // Every new listing goes to 잠실살이. Only the main-site buildings and 공동중개 stay where they are.
  formChannel = fromJoint ? 'lotte' : 'jamsilsari';
  automaticTitle = '';
  titleEdited = Boolean(fromImport);
  listingSteps.show(item || prefill || fromJoint || fromRequest ? 1 : 0);
  if (platformRequest) {
    platformRequest = null;
    setPlatformModalMode(false);
  }
  document.getElementById('properties-section')?.append(propertyModal);
  jointSource = fromJoint;
  importedSource = fromImport ? {id:fromImport.id,posted:false,mark:listingId => importedBoard.markPosted(fromImport.id,listingId)}
    : fromDraft ? {id:fromDraft.id,posted:false,mark:listingId => messengerDrafts.markUsed(fromDraft.id,listingId)} : null;
  savedListingId = '';
  propertyForm.toggleAttribute('data-from-request',fromRequest);
  propertyForm.reset();
  unconfirmedNewListing = null;
  for (const readout of propertyForm.querySelectorAll('[data-original-price]')) delete readout.dataset.originalPrice;
  propertyFormContext.invalidate();
  delete propertyForm.dataset.saved;
  delete propertyForm.dataset.saving;
  propertyForm.querySelector('[type=submit]').hidden = false;
  propertyImageGeneration += 1;
  propertyImagesPending = false;
  togglePropertyFormDisabled(false);
  propertyModalReturnFocus = document.activeElement;
  showImportedReviewNotes(propertyForm,importedDraft?.notes);
  editingId = item?.id || null;
  editingOwnerAnswer = ownerAnswer;
  const openContext = propertyFormContext.capture(editingId);
  editingPublication = null;
  editingHistoryLoaded = false;
  publicationRetry = null;
  clearPropertyFormMessage();
  if (editingId) {
    document.getElementById('modalTitle').textContent = '매물 수정';
    fillForm(item);
    bindEditorRecordActions(item);
    editingChannel = item.visibility === '잠실살이' ? 'jamsilsari' : item.visibility === '롯데부동산' ? 'lotte' : '';
    formChannel = requestedChannel || editingChannel;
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
    propertyForm.elements.namedItem('contactPhone').value = SAFE_CONTACT_PHONE;
    if (!fromImport) {
      propertyForm.elements.namedItem('requested_on').value = localDateValue();
      propertyForm.elements.namedItem('direction_basis').value = '거실 창 기준';
    }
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
      transactionTypeSelect.dispatchEvent(new Event('change'));
    }
  }
  if (prefill) applyListingPrefill(prefill);
  syncUnifiedListingEditor();
  if (fromRegister) markBuildingRegisterFields(propertyForm,Object.keys(prefill));
  initialPropertyFormSnapshot = listingFormSnapshot(propertyForm);
  if (ownerAnswer && editingHistoryLoaded) {
    for (const [name,value] of Object.entries(ownerPriceFields(ownerAnswer,item.property_type))) propertyForm.elements.namedItem(name).value = value;
    setPropertyFormMessage('집주인이 알려 준 금액을 넣었습니다. 확인한 뒤 수정한 내용을 저장해 주세요.','info');
  }
  propertyModal.hidden = false;
  propertyModal?.classList.add('active');
  propertyModal.scrollIntoView({block:'start'});
  syncUnifiedListingEditor();
  if (!editingId && !fromJoint && !fromRequest && !fromImport && !fromDraft) listingDraft.open(true);
  if (focusPrice && editingId) {
    const priceNames = applicablePriceFields(item).map(({name}) => name);
    for (const name of priceNames) propertyForm.querySelector(`[data-money-readout="${name}"]`).dataset.originalPrice = propertyForm.elements.namedItem(name).value;
    updateMoneyReadouts();
    listingSteps.show(2,true);
    propertyForm.elements.namedItem(priceNames[0])?.focus();
  } else if (prefill && editingId) {
    listingSteps.show(2,true);
    const priceName = Object.hasOwn(prefill,'price') ? 'price' : Object.hasOwn(prefill,'deposit') ? 'deposit' : 'monthlyRent';
    propertyForm.elements.namedItem(priceName)?.focus();
  } else if (!editingId) listingSteps.show(prefill || fromJoint || fromRequest ? 1 : 0,true);
  else if (!propertyModal.contains(document.activeElement)) document.getElementById('closeModal')?.focus();
}

function fillPublicationForm(publication) {
  const values = {...(publication?.legal_display || {}), ...(publication?.verification_evidence || {}), tier:publication?.tier,
    intake_channel:publication?.intake_channel, tenant_method:publication?.tenant_method};
  if (values.location) values.address = values.location;
  if (values.floor_band) values.floor = values.floor_actual;
  for (const [key,value] of Object.entries(values.fee_items || {})) values[`fee_item_${key}`] = value;
  for (const [name,value] of Object.entries(values)) {
    const control = propertyForm.elements.namedItem(name);
    if (!control || value == null) continue;
    if (control.type === 'checkbox') control.checked = name === 'fee_unitemized' && value === true;
    else control.value = String(value);
  }
  propertyForm.elements.namedItem('confirmation_source').value = inferConfirmationSource(values);
  propertyForm.elements.namedItem('confirmation_visited').value = publication?.tier === 'site_visit' ? 'yes' : 'no';
  const advertising = inferAdvertisingChoice(values.advertising_terms);
  propertyForm.elements.namedItem('advertising_choice').value = advertising.choice;
  propertyForm.elements.namedItem('advertising_custom').value = advertising.custom;
  syncConfirmationIntake();
  renderTierChecks();
  for (const [name,value] of Object.entries(values)) {
    const control = propertyForm.elements.namedItem(name);
    if (!control || value == null) continue;
    if (control.type === 'checkbox') control.checked = name === 'fee_unitemized' && value === true;
    else control.value = String(value);
  }
  syncConfirmationIntake();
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
    const tier = {owner_listed:'소유자 의뢰',site_visit:'방문 확인',tenant_listed:'임차인 의뢰',withdrawn:'게시 내림',ad_unconfirmed:'중개사 재확인 필요'}[row.tier];
    const evidence = row.verification_evidence || {};
    const day = formatKst(row.verified_at) || '날짜 없음';
    const heading = row.tier === 'ad_unconfirmed' ? [tier,`올린 날 ${day}`] : [day,tier || '확인 등급 없음'];
    item.textContent = [...heading,row.intake_channel,evidence.requested_on && `의뢰일 ${evidence.requested_on}`,evidence.office_verified === true && '등록증과 신고 전화 일치 확인',evidence.landlord_consent === true && '집주인 동의 확인'].filter(Boolean).join(' · ');
    return item;
  }));
  details.hidden = history.length === 0;
}

function staffVerificationChanged(row, previous) {
  if (row.staffVerifiedAt === undefined) throw new Error('Verification date unavailable');
  return Number.isFinite(Date.parse(row.staffVerifiedAt)) && row.staffVerifiedAt !== previous;
}

function bindEditorRecordActions(item) {
  const actions = propertyForm.querySelector('[data-editor-record-actions]');
  if (!actions) return;
  actions.hidden = false;
  const confirm = actions.querySelector('[data-editor-confirm]');
  const schedule = actions.querySelector('[data-editor-schedule]');
  const close = actions.querySelector('[data-editor-close]');
  const context = propertyFormContext.capture(item.id);
  const isCurrent = () => propertyFormContext.isCurrent(context, editingId) &&
    !document.getElementById('properties-section').hidden;
  confirm.disabled = close.disabled = false;
  confirm.hidden = Boolean(item.closed_at);
  close.textContent = item.closed_at ? '다시 공개' : '거래 완료';
  let staffVerifiedAt = item.staffVerifiedAt;
  confirm.onclick = () => {
    const url = location.hash;
    const sameScreen = () => isCurrent() && location.hash === url;
    return saveListingStatus({button:confirm,item,action:'confirm',
      write:() => confirmListingAvailable(item.id),
      matches:row => staffVerificationChanged(row,staffVerifiedAt),
      isCurrent:sameScreen,
      canUnlock:() => propertyFormContext.isCurrent(context,editingId),
      notify:message => setPropertyFormMessage(message,'error'),
      async afterSave() {
        try {
          const row = (await getAdminListings()).find(row => row.id === item.id);
          if (row) staffVerifiedAt = row.staffVerifiedAt;
          if (sameScreen()) await loadListingsAdmin(false,sameScreen);
        } catch { /* The write itself was acknowledged. */ }
        if (sameScreen()) setPropertyFormMessage('거래 가능 여부를 확인했습니다.','success');
      },
    });
  };
  schedule.onclick = () => { closeModal(true); openAvailabilityPanel(item); };
  let uncertainClose = false;
  close.onclick = async () => {
    const closing = !item.closed_at;
    if (closing && !window.confirm(`「${item.title || '이 매물'}」을 거래 완료로 바꿀까요? 사이트에서 바로 내려갑니다. 기록은 [거래 완료]에 남고, 잘못 눌렀으면 거기서 다시 공개할 수 있습니다.`)) return;
    close.disabled = true;
    setPropertyFormMessage('거래 상태를 바꾸는 중입니다.','info');
    try {
      await refreshAdminSession();
      const matches = async () => {
        const row = (await getAdminListings(true)).find(row => row.id === item.id);
        if (!row || row.admin_deleted_at || !Object.hasOwn(row,'closed_at')) throw new Error('Listing unavailable');
        return Boolean(row.closed_at) === closing;
      };
      const alreadyChanged = uncertainClose && await matches();
      if (!isCurrent()) return;
      if (!alreadyChanged) {
        uncertainClose = true;
        try { await setListingClosed(item.id, closing); }
        catch {
          if (!await matches()) {
            uncertainClose = false;
            if (isCurrent()) setPropertyFormMessage('목록에서 거래 상태가 그대로인 것을 확인했습니다. 다시 눌러 주세요.','error');
            return;
          }
        }
      }
      if (!isCurrent()) { await getAdminListings(true); return; }
      closeModal(true);
      await loadListingsAdmin(true);
    } catch {
      if (isCurrent()) setPropertyFormMessage('거래 상태를 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.','error');
    } finally {
      if (propertyFormContext.isCurrent(context, editingId)) close.disabled = false;
    }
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
  const finishedImport = importedSource?.posted;
  importedSource = null;
  showImportedReviewNotes(propertyForm);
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
  initialPropertyFormSnapshot = '';
  renderImagePreviews();
  clearPropertyFormMessage();
  if (savedListingId) loadListingsAdmin();
  propertyModalReturnFocus?.focus?.();
  propertyModalReturnFocus = null;
  if (finishedImport) void importedBoard.refresh();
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
  if (importedSource && !closeModal()) return;
  activateSection('properties');
  window.history.replaceState(null, '', '#properties');
  openModal(null,'',null,null,null,true);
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



// ============================================
// 이미지 처리
// ============================================

/**
 * 이미지 파일이 선택되었을 때 호출됩니다.
 * 최대 10개까지 허용하며, 줄인 뒤에도 5MB를 넘는 파일은 거부합니다.
 * 모든 이미지는 자동으로 리사이징됩니다.
 *
 * @async
 * @param {Event} e - 파일 입력 이벤트
 */
async function onImagesSelected(e) {
  const generation = ++propertyImageGeneration;
  const files = Array.from(e.target.files || []);
  if (files.length + uploadedImages.length + existingImages.length > 10) {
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
  const refused = [];
  try {
    for (const file of files) {
      // Phone photos are often over 5MB, so the limit applies to the reduced file.
      const resizedFile = await resizeImage(file).catch(() => null);
      if (!resizedFile || resizedFile.size > 5 * 1024 * 1024) {
        refused.push(file.name);
        continue;
      }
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
    if (generation === propertyImageGeneration) {
      if (refused.length) setPropertyFormMessage(`넣지 못한 사진이 있습니다: ${refused.join(', ')}. 다른 사진을 골라 주세요.`, 'error');
      else setPropertyFormMessage('사진을 넣었습니다.', 'success');
    }
  } catch (error) {
    if (generation === propertyImageGeneration) setPropertyFormMessage(error?.message || '이미지를 처리하지 못했습니다.', 'error');
  } finally {
    if (generation === propertyImageGeneration) {
      propertyImagesPending = false;
      e.target.value = '';
      renderImagePreviews();
      syncUnifiedListingEditor();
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
  const images = [...existingImages,...uploadedImages];
  imageOrder = imageOrder.filter(image => images.includes(image));
  imageOrder.push(...images.filter(image => !imageOrder.includes(image)));
  renderListingImages(imagePreviewContainer,imageOrder, {
    busy: propertyImagesPending,
    remove(image) {
      const source = typeof image === 'string' ? existingImages : uploadedImages;
      source.splice(source.indexOf(image),1);
    },
    changed: () => { renderImagePreviews(); syncUnifiedListingEditor(); },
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
    const channel = formChannel;
    const submittedJoint = jointSource;
    const fieldErrors = validateListingFields(propertyData);
    if (!String(propertyData.address || '').trim()) fieldErrors.address = '주소를 입력해 주세요.';
    const eligibility = channelEligibility(channel, propertyData);
    if (channel && propertyData.transactionType && propertyData.address && !eligibility.eligible) fieldErrors.address = complexPicker.dong() ? '지번 주소를 적어 주세요. 아파트는 건물 동까지 적고 호수는 빼 주세요.' : eligibility.reason;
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
      if (control?.type === 'checkbox' ? !control.checked : !String(control?.value ?? '').trim()) {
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
      if (!window.confirm('잠실살이 매물 목록에 보입니다. 올릴까요?')) return;
    }
    Object.assign(propertyData, addressParts(propertyData.address) || {});
    const submitContext = propertyFormContext.capture(editingId);
    const submittedEditingId = editingId;
    const submittedImport = importedSource;
    const submittedOwnerAnswer = editingOwnerAnswer;
    const submittedImages = [...uploadedImages];
    const submittedImageOrder = [...imageOrder];
    const isCurrentPropertySubmit = () => propertyFormContext.isCurrent(submitContext, editingId);
    if (submittedJoint && !submittedJoint.photo_allowed && submittedImages.length) {
      setPropertyFormMessage('사진 사용 허락을 먼저 확인해 주세요.', 'error');
      return;
    }

    try {
      setPropertyFormMessage('이미지와 매물 정보를 저장하는 중입니다.', 'info');
      propertyForm.dataset.saving = 'true';
      togglePropertyFormDisabled(true);
      const pending = unconfirmedNewListing;
      const sameFiles = pending && submittedImages.length === pending.files.length &&
        submittedImages.every((file,index) => file === pending.files[index]);
      const imageUrls = sameFiles ? pending.urls : await uploadImagesToSupabase(submittedImages);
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
        payload.images = submittedImageOrder.map(image => typeof image === 'string' ? image : imageUrls[submittedImages.indexOf(image)]);
        await updateListing(submittedEditingId, payload);
        propertyForm.dataset.saved = 'true'; // Never resubmit stale edit values after the listing write.
        savedListingId = submittedEditingId;
      } else if (!submittedImport && !submittedJoint) {
        payload.images = submittedImageOrder.map(image => imageUrls[submittedImages.indexOf(image)]);
        const id = pending?.id || crypto.randomUUID();
        const fields = ['title','description','price','deposit','monthly_rent','property_type','address','city','district','images'];
        const read = async () => {
          const {data,error} = await getSupabaseClient().from('property_listings')
            .select(fields.join(',')).eq('id',id).maybeSingle();
          if (error) throw error;
          return data;
        };
        const matching = row => {
          const expected = mapListingPayloadToDatabase(payload);
          return fields.every(key => JSON.stringify(row[key] ?? null) === JSON.stringify(expected[key] ?? null));
        };
        try {
          const previous = unconfirmedNewListing ? await read() : null;
          if (!isCurrentPropertySubmit()) return;
          if (previous && !matching(previous)) {
            setPropertyFormMessage('앞서 저장한 매물과 지금 입력한 내용이 다릅니다. 목록에서 먼저 확인해 주세요.','error');
            return;
          }
          unconfirmedNewListing = {id,files:submittedImages,urls:imageUrls};
          listingId = previous ? id : await createListingWithReadback(payload,id);
          if (!listingId) {
            const row = await read();
            if (!isCurrentPropertySubmit()) return;
            if (!row) {
              setPropertyFormMessage('목록에 저장된 매물이 없습니다. 다시 눌러 주세요.','error');
              return;
            }
            if (matching(row)) listingId = id;
            else throw new Error('Listing changed');
          }
        } catch {
          if (isCurrentPropertySubmit()) setPropertyFormMessage('저장 결과를 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.','error');
          return;
        }
        if (!isCurrentPropertySubmit()) return;
        propertyForm.dataset.saved = 'true';
        savedListingId = listingId;
        unconfirmedNewListing = null;
      } else {
        payload.images = submittedImageOrder.map(image => imageUrls[submittedImages.indexOf(image)]);
        if (submittedImport) propertyForm.dataset.saved = 'true'; // An unconfirmed insert must not be resubmitted.
        // The server links a joint listing once, so a retry with the same id cannot create a second one.
        const id = submittedImport?.id ?? (submittedJoint.newListingId ??= crypto.randomUUID());
        savedListingId = id;
        if (submittedJoint) {
          try {
            const result = await platformApi.rpc('pf_admin_joint_create_listing', {
              p_id: submittedJoint.id,
              p_listing: {...mapListingPayloadToDatabase(payload), id, contact_phone: SAFE_CONTACT_PHONE},
            });
            if (result !== id) throw new Error('Unknown joint save result');
          } catch (error) {
            if (!isCurrentPropertySubmit()) return;
            const rows = await platformApi.rpc('pf_admin_joint_list').catch(() => null);
            if (!isCurrentPropertySubmit()) return;
            const linked = rows?.find(row => row.id === submittedJoint.id)?.listing_id;
            if (linked !== id) {
              const changed = linked || ['23514','23505','P0002'].includes(error?.code);
              if (changed) await jointLedger.load();
              if (isCurrentPropertySubmit()) setPropertyFormMessage(changed
                ? '공개 허락이나 연결 상태가 달라졌습니다. 우리 매물의 공동중개에서 다시 확인해 주세요.'
                : rows ? '저장되지 않았습니다. 적은 내용은 그대로입니다. 다시 눌러 주세요.'
                  : '저장됐는지 확인하지 못했습니다. 적은 내용은 그대로입니다. 다시 눌러 주세요.', 'error');
              return;
            }
            // An earlier try was saved: put what is on screen now on that same listing.
            if (error?.code === '23505') await updateListing(id, payload);
          }
          if (!isCurrentPropertySubmit()) return;
          propertyForm.dataset.saved = 'true';
          listingId = id;
        } else {
          try {
            listingId = await createListingWithReadback(payload, id, {allowReadback:!submittedImport});
          } catch (error) {
            if (!submittedImport || error?.code !== '23505') throw error;
            if (error.message === 'IMPORT_ALREADY_POSTED') throw error;
            const rows = await platformApi.rpc('admin_list_listing_verifications', {listing_id:id});
            if (latestPublication(rows, id)) {
              // Published before, so only the link to the imported row can be missing.
              await importedBoard.markPosted(submittedImport.id, id).catch(() => {});
              throw error;
            }
            // An earlier attempt was saved but its answer was lost. Continue with that same listing.
            await updateListing(id, payload);
            listingId = id;
          }
        }
        if (!isCurrentPropertySubmit()) return;
        if (!listingId) {
          await loadListingsAdmin(true);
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
        if (importedSource && !await finishImportedPublication(importedSource,listingId)) return;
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
      if (submittedImport && err?.code === '23505' && propertyForm.dataset.saved) {
        await showImportedPostingConflict(submittedImport);
        return;
      }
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

function showPublicationFailure(visible) {
  const context = propertyFormContext.capture(editingId);
  const message = visible === 'jamsilsari'
    ? '매물은 저장됐지만 잠실살이에는 이전 게시 내용이 그대로 보입니다.'
    : '매물은 저장됐고 손님에게는 아직 보이지 않습니다. 잠실살이에는 아직 올리지 못했습니다.';
  setPropertyFormMessage(message, 'error');
  const retry = createAdminButton('다시 올리기', 'admin-primary');
  retry.addEventListener('click', async () => {
    if (!publicationRetry) return;
    const {listingId,payload,before} = publicationRetry;
    retry.disabled = true;
    const outcome = await publishUnifiedListing(listingId,payload,before);
    retry.disabled = false;
    if (outcome === 'published' && propertyFormContext.isCurrent(context, editingId)) {
      if (importedSource && !await finishImportedPublication(importedSource,listingId)) return;
      if (platformRequest?.listingId === listingId && !await linkPendingListingRequest(platformRequest)) return;
      await loadListingsAdmin(true);
      if (propertyFormContext.isCurrent(context, editingId)) {
        showUnifiedCompletion(listingId,'jamsilsari',Boolean(editingId));
      }
    }
  });
  propertyFormMessage.append(' ',retry);
}

async function showImportedPostingConflict(source) {
  if (source === importedSource) closeModal(true);
  await importedBoard.refresh(importedAlreadyPostedMessage);
  refreshToday?.('imported');
}

async function finishImportedPublication(source,listingId) {
  if (source !== importedSource || source.linking) return false;
  source.linking = true;
  try {
    await source.mark(listingId);
    source.posted = true;
    if (source !== importedSource) { void importedBoard.refresh('',false); return false; }
    return true;
  } catch (error) {
    if (importedAlreadyPosted(error)) {
      await showImportedPostingConflict(source);
      return false;
    }
    if (source !== importedSource) return false;
    setPropertyFormMessage('잠실살이에는 올렸지만 가져온 목록의 상태를 바꾸지 못했습니다. 매물은 다시 올리지 말고 상태만 다시 바꿔 주세요.', 'error');
    const retry = createAdminButton('상태만 다시 바꾸기','admin-primary');
    retry.addEventListener('click',async () => {
      if (retry.disabled || source !== importedSource) return;
      retry.disabled = true;
      if (!await finishImportedPublication(source,listingId)) return;
      await loadListingsAdmin(true);
      if (source === importedSource) showUnifiedCompletion(listingId,'jamsilsari',false);
    });
    propertyFormMessage.append(' ',retry);
    return false;
  } finally { source.linking = false; }
}

function showUnifiedCompletion(listingId, channel, edited) {
  if (!edited && !jointSource && !importedSource && !propertyForm.hasAttribute('data-from-request')) listingDraft.clear();
  savedListingId = listingId;
  const message = edited ? '수정한 내용을 저장했습니다.' : channel === 'jamsilsari' ? '잠실살이에 올렸습니다.' : '저장했습니다. 링크를 받은 손님만 볼 수 있습니다.';
  setPropertyFormMessage(message, 'success');
  const actions = document.createElement('span');
  actions.className = 'admin-message__actions';
  const [viewLabel,portalLabel,anotherLabel,listLabel] = SUCCESS_ACTION_LABELS;
  const view = createAdminButton(viewLabel,'admin-btn admin-btn--ghost');
  view.addEventListener('click', () => window.open(channel === 'jamsilsari' ? `../jamsilsari/listing.html?id=${encodeURIComponent(listingId)}` : `../listing-detail.html?id=${encodeURIComponent(listingId)}`,'_blank','noopener'));
  const portal = createAdminButton(portalLabel,'admin-btn admin-btn--ghost');
  portal.addEventListener('click', () => {
    const listing = cachedAdminListings?.find(item => item.id === listingId);
    if (listing) portalPosting.open(listing);
    else setPropertyFormMessage('매물 목록에서 방금 올린 매물을 확인한 뒤 다른 곳에 올려 주세요.', 'info');
  });
  const another = createAdminButton(anotherLabel,'admin-btn admin-btn--ghost');
  another.addEventListener('click', () => {
    closeModal(true);
    window.history.replaceState(null, '', '#properties');
    activateSection('properties');
    openModal();
  });
  const list = createAdminButton(listLabel,'admin-btn admin-btn--ghost');
  list.addEventListener('click', () => leaveModal(true));
  actions.append(view,portal,another,list);
  propertyFormMessage.append(' ',actions);
  propertyForm.classList.add('has-save-receipt');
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

// A retry reuses photos that already reached storage.
const uploadedImageUrls = new WeakMap();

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
      let url = uploadedImageUrls.get(img.file);
      if (!url) {
        ({url} = await uploadImage(img.file) || {});
        if (!url) throw new Error('이미지 URL 생성에 실패했습니다.');
        uploadedImageUrls.set(img.file,url);
      }
      urls.push(url);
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
    const photoDisabled = Boolean(jointSource && !jointSource.photo_allowed);
    propertyForm.querySelector('[data-listing-image-picker]').disabled = propertyImagesInput.disabled = photoDisabled;
    const note = propertyForm.querySelector('[data-joint-editor-note]');
    note.hidden = !jointSource;
    note.textContent = jointSource ? `공동중개 매물은 매물 목록에 나오지 않고, 링크를 받은 손님만 볼 수 있습니다.${photoDisabled ? ' 사진 사용 허락이 없어 사진은 추가할 수 없습니다.' : ''}` : '';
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
  imageOrder = [];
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
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('unreadable image'));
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
          if (!blob) { reject(new Error('unreadable image')); return; }
          resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }));
        }, 'image/jpeg', quality);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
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
