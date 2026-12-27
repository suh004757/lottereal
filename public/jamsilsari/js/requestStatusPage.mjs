import {formatManwonAmount} from '../../js/utils/propertyPrice.mjs';
import {PRIVATE_TOKEN,callPublicRpc,takeTokenFromFragment} from './privateLink.mjs';

const $ = selector => document.querySelector(selector);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LABELS = {
  seek:{new:'접수했어요',contacted:'살펴보고 있어요',searching:'매물을 찾고 있어요',done:'마쳤어요'},
  owner:{new:'접수했어요',reviewing:'살펴보고 있어요',published:'매물을 올렸어요',rejected:'전화로 안내해 드려요'},
};
const TYPES = {sale:'매매',jeonse:'전세',monthly:'월세',monthly_rent:'월세',short_term:'단기임대','short-term':'단기임대'};
const storageKey = 'jamsilsari.request-status';
const incoming = Boolean(location.hash && location.hash !== '#main');
let token = incoming ? takeTokenFromFragment() : null;
try {
  if (incoming) sessionStorage.removeItem(storageKey);
  else {
    // Reload, or coming back from a listing in the same tab.
    const saved = sessionStorage.getItem(storageKey);
    if (PRIVATE_TOKEN.test(saved || '')) token = saved;
  }
} catch { /* opening the saved link still works */ }
let current = null;

$('#show-end-confirm').addEventListener('click',() => {
  $('#end-confirm').hidden = false;
  $('#end-confirm').focus();
});
$('#cancel-end').addEventListener('click',() => {
  $('#end-confirm').hidden = true;
  $('#show-end-confirm').focus();
});
$('#end-request').addEventListener('click',() => changeEnded(true));
$('#resume-request').addEventListener('click',() => changeEnded(false));

start();

async function start() {
  if (!token) return unavailable();
  try {
    const result = await callPublicRpc('pf_request_status_read',{p_token:token});
    if (!validStatus(result)) return unavailable();
    try { sessionStorage.setItem(storageKey,token); } catch { /* no tab storage */ }
    render(result);
  } catch {
    unavailable();
  }
}

function validStatus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !['seek','owner'].includes(value.kind)) return false;
  if (typeof value.transaction_type !== 'string' || !LABELS[value.kind][value.status]) return false;
  if (!Array.isArray(value.places) || !value.places.every(place => typeof place === 'string')) return false;
  if (!validAmount(value.amount) || !validAmount(value.monthly) || typeof value.ended_by_self !== 'boolean') return false;
  if (!Array.isArray(value.history) || !value.history.every(item => item && LABELS[value.kind][item.status]
    && (item.date === null || /^\d{4}-\d{2}-\d{2}$/.test(item.date)))) return false;
  return Array.isArray(value.listings) && value.listings.every(item => item && UUID.test(item.id) && typeof item.title === 'string'
    && ['jamsilsari','lotte'].includes(item.site));
}

function validAmount(value) {return value === null || (Number.isInteger(value) && value >= 0);}

function render(value) {
  current = value;
  $('#status-loading').hidden = true;
  $('#status-unavailable').hidden = true;
  $('#status-content').hidden = false;
  $('#request-title').textContent = value.places.length ? value.places.join(', ') : '요청한 집';
  $('#request-type').textContent = TYPES[value.transaction_type] || value.transaction_type;
  $('#request-price-label').textContent = value.kind === 'seek' ? '예산' : '희망 금액';
  $('#request-price').textContent = price(value);
  paintHistory(value);
  $('#listings-title').textContent = value.kind === 'seek' ? '소개해 드린 매물' : '공개된 매물';
  paintListings(value.listings);
  paintActions(value);
}

function paintHistory(value) {
  const history = [...value.history];
  if (history.at(-1)?.status !== value.status) history.push({status:value.status,date:null});
  $('#status-history').replaceChildren(...history.map((item,index) => {
    const row = document.createElement('li');
    const isCurrent = index === history.length - 1;
    if (isCurrent) { row.className = 'current'; row.setAttribute('aria-current','step'); }
    const label = document.createElement('strong');
    label.textContent = `${isCurrent ? '지금: ' : ''}${LABELS[value.kind][item.status]}`;
    row.append(label);
    if (item.date) {
      const date = document.createElement('time');
      date.dateTime = item.date;
      date.textContent = item.date.replaceAll('-','.');
      row.append(date);
    }
    return row;
  }));
}

function paintListings(listings) {
  const section = $('#status-listings'), list = section.querySelector('ul');
  section.hidden = !listings.length;
  list.replaceChildren(...listings.map(item => {
    const row = document.createElement('li'), anchor = document.createElement('a');
    anchor.href = `${item.site === 'lotte' ? '../listing-detail.html' : 'listing.html'}?id=${encodeURIComponent(item.id)}`;
    anchor.textContent = item.title || '매물 보기';
    row.append(anchor);
    return row;
  }));
}

function paintActions(value) {
  const seek = value.kind === 'seek';
  $('#seek-actions').hidden = !seek;
  $('#owner-help').hidden = seek;
  $('#end-confirm').hidden = true;
  if (seek) {
    $('#seek-open-actions').hidden = value.ended_by_self || value.status === 'done';
    $('#seek-ended-actions').hidden = !value.ended_by_self;
  } else {
    $('#owner-help-text').textContent = value.status === 'rejected'
      ? '요청 처리 결과는 중개사무소로 전화해 확인해 주세요.'
      : '요청을 취소하거나 조건을 바꾸려면 중개사무소로 전화해 주세요.';
  }
  $('#status-message').textContent = '';
}

async function changeEnded(ended) {
  if (!token || current?.kind !== 'seek') return unavailable();
  const buttons = [$('#end-request'),$('#resume-request')];
  buttons.forEach(button => button.disabled = true);
  $('#status-message').textContent = '요청을 바꾸고 있어요.';
  try {
    const result = await callPublicRpc('pf_request_status_set_ended',{p_token:token,p_ended:ended});
    if (!validStatus(result)) return unavailable();
    render(result);
    $('#status-message').textContent = ended ? '요청을 끝냈어요.' : '다시 매물을 찾도록 요청했어요. 공개 조건은 자동으로 다시 올라가지 않아요.';
    $('#status-message').focus();
  } catch {
    $('#status-message').textContent = '바꾸지 못했어요. 잠시 뒤 다시 누르거나 0507-1402-5055로 전화해 주세요.';
    $('#status-message').focus();
  } finally {
    buttons.forEach(button => button.disabled = false);
  }
}

function unavailable() {
  token = null;
  try { sessionStorage.removeItem(storageKey); } catch { /* no tab storage */ }
  current = null;
  $('#status-loading').hidden = true;
  $('#status-content').hidden = true;
  $('#status-unavailable').hidden = false;
  $('#status-unavailable').focus();
}

function price(value) {
  const type = TYPES[value.transaction_type] || value.transaction_type;
  const amount = money(value.amount);
  if (['월세','단기임대'].includes(type)) return `보증금 ${amount}, ${type === '단기임대' ? '월 또는 주' : '월'} ${money(value.monthly)}`;
  return amount;
}
function money(value) {return formatManwonAmount(value) || (value === 0 ? '없음' : '전화로 확인');}
