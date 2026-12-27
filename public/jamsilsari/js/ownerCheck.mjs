import {APP_CONFIG} from '../../js/config/appConfig.js';
import {formatManwonAmount} from '../../js/utils/propertyPrice.mjs';

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const SEND_FAILED = '보내지 못했어요. 잠시 뒤 다시 눌러 주세요.';
const elements = Object.fromEntries([
  'loading','unavailable','check','listing-title','listing-type','listing-price','question','price-form',
  'amount-field','amount','monthly-field','monthly','price-error','review','review-title','review-detail',
  'submit-answer','done','done-message','status',
].map((id) => [id, document.getElementById(id)]));

let token = takeTokenFromFragment();
let listing = null;
let draft = null;

start();

async function start() {
  if (!token || !APP_CONFIG.SUPABASE_URL || !APP_CONFIG.SUPABASE_KEY) return showUnavailable();
  try {
    const result = await callRpc('pf_owner_check_read', {p_token: token});
    if (!isListing(result)) return showUnavailable();
    listing = result;
    renderListing();
  } catch {
    showUnavailable();
  }
}

function takeTokenFromFragment() {
  const value = location.hash.slice(1);
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  return TOKEN_PATTERN.test(value) ? value : null;
}

async function callRpc(name, body) {
  const endpoint = new URL(`/rest/v1/rpc/${name}`, APP_CONFIG.SUPABASE_URL);
  const response = await fetch(endpoint, {
    method: 'POST',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    credentials: 'omit',
    headers: {
      apikey: APP_CONFIG.SUPABASE_KEY,
      Authorization: `Bearer ${APP_CONFIG.SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('RPC unavailable');
  return response.json();
}

function isListing(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.title === 'string' && value.title.trim()
    && typeof value.transaction_type === 'string'
    && Number.isInteger(value.remaining) && value.remaining >= 0 && value.remaining <= 3;
}

function renderListing() {
  elements.loading.hidden = true;
  elements.unavailable.hidden = true;
  elements.check.hidden = false;
  elements.question.hidden = false;
  elements['price-form'].hidden = true;
  elements.review.hidden = true;
  elements.done.hidden = true;
  elements.status.textContent = '';
  elements['listing-title'].textContent = listing.title;
  elements['listing-type'].textContent = typeLabel(listing.transaction_type);
  elements['listing-price'].textContent = priceLabel(listing);
  configurePriceFields();
  if (['available','closed','price'].includes(listing.answer)) {
    showDone();
  }
}

function configurePriceFields() {
  const rental = isMonthlyType(listing.transaction_type);
  elements['amount-field'].hidden = false;
  elements['monthly-field'].hidden = !rental;
  elements['monthly-field'].querySelector('label').firstChild.textContent = rentalPeriod(listing.transaction_type) === '주' ? '주 금액 ' : '월 금액 ';
  elements.amount.value = integerOrBlank(listing.suggested_amount ?? listing.amount);
  elements.monthly.value = rental ? integerOrBlank(listing.suggested_monthly ?? listing.monthly) : '';
  const amountName = rental ? '보증금' : '금액';
  elements['amount-field'].querySelector('label').firstChild.textContent = `${amountName} `;
}

document.querySelectorAll('[data-answer]').forEach((button) => button.addEventListener('click', () => {
  const answer = button.dataset.answer;
  if (answer === 'price') {
    elements.question.hidden = true;
    elements['price-form'].hidden = false;
    elements.amount.focus();
    return;
  }
  openReview({answer, amount: null, monthly: null});
}));

elements['price-form'].addEventListener('submit', (event) => {
  event.preventDefault();
  const amount = parseAmount(elements.amount.value);
  const monthly = isMonthlyType(listing.transaction_type) ? parseAmount(elements.monthly.value) : null;
  if (amount === null || (isMonthlyType(listing.transaction_type) && monthly === null)) {
    elements['price-error'].textContent = '금액을 숫자로 입력해 주세요. 0원도 0으로 적을 수 있어요.';
    return;
  }
  elements['price-error'].textContent = '';
  openReview({answer: 'price', amount, monthly});
});

document.querySelector('[data-back]').addEventListener('click', resetQuestion);
document.querySelector('[data-edit]').addEventListener('click', () => {
  elements.review.hidden = true;
  if (draft?.answer === 'price') {
    elements['price-form'].hidden = false;
    elements.amount.focus();
  } else resetQuestion();
});
document.querySelector('[data-correct]').addEventListener('click', resetQuestion);

elements['submit-answer'].addEventListener('click', async () => {
  if (!draft || !token) return showUnavailable();
  elements['submit-answer'].disabled = true;
  elements['submit-answer'].textContent = '보내는 중…';
  elements.status.textContent = '';
  try {
    const result = await callRpc('pf_owner_check_answer', {
      p_token: token,
      p_answer: draft.answer,
      p_amount: draft.amount,
      p_monthly: draft.monthly,
    });
    if (!isListing(result)) return showUnavailable();
    listing = result;
    renderListing();
    elements.done.focus();
  } catch {
    elements.status.textContent = SEND_FAILED;
  } finally {
    elements['submit-answer'].disabled = false;
    elements['submit-answer'].textContent = '이대로 보내기';
  }
});

function openReview(nextDraft) {
  draft = nextDraft;
  elements.question.hidden = true;
  elements['price-form'].hidden = true;
  elements.review.hidden = false;
  const labels = {available: '아직 있어요', closed: '거래됐어요', price: '금액이 바뀌었어요'};
  elements['review-title'].textContent = labels[draft.answer];
  elements['review-detail'].textContent = draft.answer === 'price'
    ? changedPriceLabel(draft)
    : draft.answer === 'available' ? '집주인이 확인한 날짜를 바로 기록해요.' : '중개사무소가 확인한 뒤 매물을 내려요.';
  elements.review.focus();
}

function resetQuestion() {
  draft = null;
  elements.done.hidden = true;
  elements.review.hidden = true;
  elements['price-form'].hidden = true;
  elements.question.hidden = false;
  elements.status.textContent = '';
  elements.question.querySelector('button').focus();
}

function showDone() {
  elements.question.hidden = true;
  elements.done.hidden = false;
  document.querySelector('[data-correct]').hidden = listing.remaining === 0;
  elements['done-message'].textContent = listing.remaining > 0
    ? `답변을 기록했어요. 앞으로 ${listing.remaining}번 더 고칠 수 있어요.`
    : '답변을 기록했어요. 더 고치려면 중개사무소에 전화해 주세요.';
}

function showUnavailable() {
  token = null;
  listing = null;
  elements.loading.hidden = true;
  elements.check.hidden = true;
  elements.unavailable.hidden = false;
  elements.unavailable.focus();
}

function parseAmount(value) {
  const normalized = String(value).trim();
  if (!/^\d{1,9}$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isSafeInteger(number) ? number : null;
}
function integerOrBlank(value) { return Number.isInteger(value) && value >= 0 ? String(value) : ''; }
function isMonthlyType(type) { return ['monthly','monthly_rent','월세','short_term','short-term','단기임대'].includes(type); }
function typeLabel(type) { return ({sale:'매매',jeonse:'전세',monthly:'월세',monthly_rent:'월세',short_term:'단기임대','short-term':'단기임대'})[type] || type; }
function rentalPeriod(type) { return typeLabel(type) === '단기임대' ? '주' : '월'; }
function money(value) { return formatManwonAmount(value) || '없음'; }
function priceLabel(item) {
  if (isMonthlyType(item.transaction_type)) return `보증금 ${money(item.amount)}, ${rentalPeriod(item.transaction_type)} ${money(item.monthly)}`;
  return formatManwonAmount(item.amount) || '아직 정하지 않았어요';
}
function changedPriceLabel(item) {
  const amount = isMonthlyType(listing.transaction_type)
    ? `보증금 ${money(item.amount)}, ${rentalPeriod(listing.transaction_type)} ${money(item.monthly)}` : money(item.amount);
  return `${amount}. 중개사무소가 확인한 뒤 금액을 고쳐요.`;
}
