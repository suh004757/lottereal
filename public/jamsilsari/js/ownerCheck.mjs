import {formatManwonAmount} from '../../js/utils/propertyPrice.mjs';
import {readManwon,moneyError,MONEY_MAX} from '../../js/utils/manwonInput.mjs';
import {callPublicRpc,takeTokenFromFragment} from './privateLink.mjs';

const SEND_FAILED = '보내지 못했어요. 잠시 뒤 다시 눌러 주세요.';
const elements = Object.fromEntries([
  'loading','unavailable','check','listing-title','listing-type','listing-price','question','price-form',
  'amount-field','amount','monthly-field','monthly','price-error','review','review-title','review-detail',
  'submit-answer','done','done-message','status',
].map((id) => [id, document.getElementById(id)]));

let token = takeTokenFromFragment();
let listing = null;
let draft = null;
const amountRules = {amount:{max:MONEY_MAX.budget},monthly:{max:MONEY_MAX.monthly}};
function updateAmounts() {
  for (const [key,rules] of Object.entries(amountRules)) document.getElementById(`${key}-output`).textContent = readManwon(elements[key].value,rules).text ?? '';
}

start();

async function start() {
  if (!token) return showUnavailable();
  try {
    const result = await callPublicRpc('pf_owner_check_read', {p_token: token});
    if (!isListing(result)) return showUnavailable();
    listing = result;
    renderListing();
  } catch {
    showUnavailable();
  }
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
  updateAmounts();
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

elements['price-form'].addEventListener('input', () => {updateAmounts();elements['price-error'].textContent = '';});
elements['price-form'].addEventListener('submit', (event) => {
  event.preventDefault();
  const rental = isMonthlyType(listing.transaction_type), values = {monthly:null};
  for (const key of rental ? ['amount','monthly'] : ['amount']) {
    const result = readManwon(elements[key].value,amountRules[key]);
    if (result.error) {
      const label = key === 'monthly' ? `${rentalPeriod(listing.transaction_type)} 금액` : rental ? '보증금' : '금액';
      elements['price-error'].textContent = moneyError(result.error,label,amountRules[key]);
      elements[key].focus();return;
    }
    values[key] = Number(result.value);
  }
  elements['price-error'].textContent = '';
  openReview({answer:'price',...values});
});
elements['price-form'].querySelector('[type=submit]').disabled = false;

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
    const result = await callPublicRpc('pf_owner_check_answer', {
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
