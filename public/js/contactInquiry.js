import { createInquiry,getListingById } from './services/backendAdapter.js';
import { listingNumberLabel } from './utils/listingNumber.mjs';
import { SHORTSTAY_LISTING_ID } from './utils/leaseQuote.mjs';
import {prefillJamsilsari} from './jamsilsariInquiry.mjs';
import {
  buildInquiryPayload,
  buildInquiryAnalyticsEvent,
  inquiryValuesFromFormData,
  normalizeInquiryIntent
} from './inquiryMvp.js';

const form = document.querySelector('[data-inquiry-mvp-form]');
const status = document.querySelector('[data-inquiry-status]');
const listingReference = document.querySelector('[data-external-listing-field]');
const submitButton = form?.querySelector('button[type="submit"]');

const legacyListingInquiry = new URLSearchParams(window.location.search).get('intent') === 'listing';
if (legacyListingInquiry) window.location.replace('jamsilsari/seek.html');

if (form && !legacyListingInquiry) {
  applyQueryPrefill();
  syncListingReference();

  form.querySelectorAll('input[name="inquiryType"]').forEach((input) => {
    input.addEventListener('change', syncListingReference);
  });
  form.elements.sourceChannel.addEventListener('change', syncListingReference);

  form.addEventListener('submit', submitInquiry);
  // The browser's own validation bubble often does not appear in in-app browsers
  // (KakaoTalk), so the first invalid field also gets a visible status message.
  let invalidShown = false;
  form.addEventListener('invalid', (event) => {
    if (invalidShown) return;
    invalidShown = true;
    setTimeout(() => { invalidShown = false; }, 0);
    showStatus(invalidFieldMessage(event.target?.name), 'error');
  }, true);
}

function invalidFieldMessage(name) {
  if (name === 'privacyConsent') return '연락처 수집 동의에 체크해 주세요.';
  if (name === 'phone') return '연락받을 전화번호를 입력해 주세요.';
  return '필수 항목을 선택해 주세요.';
}

function selectedInquiryType() {
  return form?.querySelector('input[name="inquiryType"]:checked')?.value || 'callback';
}

function syncListingReference() {
  if (!listingReference) return;
  const isListing = selectedInquiryType() === 'listing';
  listingReference.hidden = !isListing;
  const input = listingReference.querySelector('input');
  if (input) input.required = isListing && ['zigbang', 'dabang'].includes(form.elements.sourceChannel.value);
}

// Someone who came from a listing has already chosen it, so the general questions are left out.
function showAskedListing(name, shortStay) {
  const asked = document.querySelector('[data-asked-listing]');
  if (!asked || !name) return;
  asked.querySelector('[data-asked-name]').textContent = name;
  asked.hidden = false;
  asked.closest('.lr-inquiry-shell').classList.add('is-listing');
  if (shortStay) document.querySelector('[data-message-help]').textContent = '날짜를 아직 못 정했으면 비워 두셔도 됩니다. 가능한 날짜와 전체 금액을 알려 드립니다.';
  if (location.hash === '#inquiry-options') document.getElementById('inquiry-options')?.scrollIntoView();
}

function applyQueryPrefill() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('from') === 'jamsilsari') {
    const id = params.get('listingId');
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id ?? '')) {
      form.querySelector('input[name="inquiryType"][value="listing"]').checked = true;
      void getListingById(id).then(row => {
        if (!row) return;
        const number = listingNumberLabel(row);
        const field = form.elements.message;
        const shortStay = id.toLowerCase() === SHORTSTAY_LISTING_ID;
        showAskedListing([row.title?.replace(/\s*\|\s*/g,', '),number].filter(Boolean).join(', '),shortStay);
        if (number && !field.value) field.value = `${number} 매물에 대해 문의합니다.\n${shortStay ? '들어가고 싶은 날: \n지낼 기간: \n' : ''}`;
      }).catch(() => {});
      return;
    }
    form.querySelector('input[name="inquiryType"][value="consultation"]').checked = true;
    void prefillJamsilsari(form,params);
    return;
  }
  const source = params.get('source');
  const listing = params.get('listing');
  const intent = normalizeInquiryIntent(params.get('intent'));
  if (intent) {
    const intentOption = form.querySelector(`input[name="inquiryType"][value="${intent}"]`);
    if (intentOption) intentOption.checked = true;
  }
  if (source && form.elements.sourceChannel?.querySelector(`option[value="${CSS.escape(source)}"]`)) {
    form.elements.sourceChannel.value = source;
  }
  if (listing) {
    const listingOption = form.querySelector('input[name="inquiryType"][value="listing"]');
    if (listingOption) listingOption.checked = true;
    form.elements.externalListingRef.value = listing.slice(0, 80);
  }
}

async function submitInquiry(event) {
  event.preventDefault();
  if (form.elements.website?.value) {
    showStatus('접수되었습니다. 확인 후 연락드리겠습니다.', 'success');
    form.reset();
    return;
  }

  const data = new FormData(form);
  let payload;
  try {
    payload = buildInquiryPayload(inquiryValuesFromFormData(data));
  } catch (error) {
    showStatus(error.message || '입력 내용을 확인해 주세요.', 'error');
    form.elements[error.field || 'phone']?.focus();
    return;
  }

  setSubmitting(true);
  showStatus('문의 내용을 안전하게 접수하고 있습니다.', 'pending');

  try {
    const result = await createInquiry(payload);
    if (!result?.success || result.persisted !== true) throw new Error('INQUIRY_NOT_PERSISTED');
    const analytics = buildInquiryAnalyticsEvent(payload);
    if (typeof window.gtag === 'function') {
      window.gtag('event', analytics.name, analytics.params);
    }
    form.reset();
    syncListingReference();
    showStatus('접수되었습니다. 확인 후 희망 시간에 전화드리겠습니다.', 'success');
  } catch (error) {
    console.error('[Inquiry] submission failed', error);
    showStatus('접수 중 문제가 생겼습니다. 잠시 후 다시 시도하거나 전화해 주세요.', 'error');
  } finally {
    setSubmitting(false);
  }
}

function setSubmitting(isSubmitting) {
  if (!submitButton) return;
  submitButton.disabled = isSubmitting;
  submitButton.textContent = isSubmitting ? '접수 중…' : '문의 남기기';
}

function showStatus(message, state) {
  if (!status) return;
  status.textContent = message;
  status.dataset.state = state;
  status.setAttribute('role', state === 'error' ? 'alert' : 'status');
}
