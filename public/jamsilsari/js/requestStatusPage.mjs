import {hasSession} from './shared.mjs';
import {LABELS,TYPES,listingHref,price,validStatus} from './requestStatusModel.mjs';
import {saveToAccount} from './memberRequests.mjs';
import {PRIVATE_TOKEN,callPublicRpc,takeTokenFromFragment} from './privateLink.mjs';
import {readCheckpoint} from './requestCheckpoint.mjs';
import {renderVisitStatus,validVisitStatus} from './visitStatusView.mjs';

const $ = selector => document.querySelector(selector);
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

$('#save-request').addEventListener('click',async event => {
  event.target.disabled = true;
  const saved = await saveToAccount(token);
  $('#save-result').textContent = saved ? '내 계정에 저장했어요. 내 계정에서 언제든 볼 수 있어요.' : '저장하지 못했어요. 로그인 상태를 확인하고 다시 눌러 주세요.';
  event.target.hidden = saved;event.target.disabled = false;
});

start();

async function start() {
  if (!token) return unavailable();
  try {
    const result = await callPublicRpc('pf_request_status_read',{p_token:token});
    if (validStatus(result)) {remember();render(result);return;}
  } catch { /* The visit link can work independently of older request links. */ }
  try {
    const visit = await callPublicRpc('pf_visit_status_read',{p_token:token});
    if (!validVisitStatus(visit)) return unavailable();
    remember();
    $('#status-loading').hidden = true;
    const section = $('#visit-status-content');
    section.hidden = false;
    renderVisitStatus(section,visit,token);
  } catch {unavailable();}
}

function remember() {
  try { sessionStorage.setItem(storageKey,token); } catch { /* no tab storage */ }
}

function render(value) {
  current = value;
  $('#status-loading').hidden = true;
  $('#status-unavailable').hidden = true;
  $('#status-content').hidden = false;
  $('#request-title').textContent = value.places.length ? value.places.join(', ') : '요청한 집';
  $('#request-type').textContent = TYPES[value.transaction_type] || value.transaction_type;
  $('#request-price-label').textContent = value.kind === 'seek' ? '예산' : '희망 금액';
  $('#request-price').textContent = price(value);
  const checkpoint = ['done','published','rejected'].includes(value.status) ? null : readCheckpoint(value.kind,value.checkpoint);
  $('#status-checkpoint').hidden = !checkpoint;
  $('#checkpoint-result').textContent = checkpoint?.line ?? '';
  $('#checkpoint-date').dateTime = checkpoint?.date ?? '';
  $('#checkpoint-date').textContent = checkpoint?.date.replaceAll('-','.') ?? '';
  paintHistory(value);
  $('#listings-title').textContent = value.kind === 'seek' ? '소개해 드린 매물' : '공개된 매물';
  paintListings(value.listings);
  paintActions(value);
  $('#save-account').hidden = !hasSession();
}

function paintHistory(value) {
  const history = [...value.history];
  if (history.at(-1)?.status !== value.status) history.push({status:value.status,date:null});
  const changes = history.filter((item,index) => item.status !== history[index+1]?.status);
  $('#status-history').replaceChildren(...changes.map((item,index) => {
    const row = document.createElement('li');
    const isCurrent = index === changes.length - 1;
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
    anchor.href = listingHref(item);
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
  $('#visit-status-content').hidden = true;
  $('#status-unavailable').hidden = false;
  $('#status-unavailable').focus();
}
