import {callPublicRpc,takeTokenFromFragment} from './privateLink.mjs';
import {askedText,forgetInquiry,inquiryLink,myInquiries,rememberInquiry} from './inquiryThread.mjs';
import {askFields} from './askListing.mjs';
import {generalPayload,readAbout} from './inquiryStart.mjs';
import {el,link} from './shared.mjs';

const $ = id => document.getElementById(id);
const when = value => new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'});
const REFRESH = 20000;
let token = takeTokenFromFragment(), shown = '', busy = false;

function bubble({sender,signed_as,body,created_at}) {
  const item = el('li',null,{class:sender === 'office' ? 'talk-office' : 'talk-mine'});
  item.append(el('strong',sender === 'office' ? `롯데공인중개사사무소 ${signed_as}` : '나'),el('p',body),el('time',when(created_at),{datetime:created_at}));
  return item;
}
function paint(thread) {
  const key = JSON.stringify(thread.messages);
  if (key === shown) return false;
  const grew = shown !== '' && thread.messages.at(-1)?.sender === 'office';
  shown = key;
  $('talk').replaceChildren(bubble({sender:'customer',body:askedText(thread.question) || '문의를 남겼어요.',created_at:thread.created_at}),...thread.messages.map(bubble));
  const answered = thread.messages.some(row => row.sender === 'office');
  $('talk-wait').hidden = answered;
  if (grew) $('talk-news').textContent = '새 답이 도착했어요.';
  return true;
}
function only(id) { for (const name of ['talk-loading','talk-none','talk-start','talk-content']) $(name).hidden = name !== id; }

function showList() {
  const rows = myInquiries();
  only('talk-start');
  $('talk-list').hidden = !rows.length;
  $('my-inquiries').replaceChildren(...rows.map(row => {
    const item = el('li'), open = link(row.title || '남긴 문의',inquiryLink(row.token));
    open.addEventListener('click',event => { event.preventDefault(); token = row.token; void openThread(); });
    item.append(open);
    return item;
  }));
}
async function openThread() {
  only('talk-loading');shown = '';
  try {
    const thread = await callPublicRpc('pf_inquiry_read',{p_token:token});
    if (!thread) { forgetInquiry(token); token = null; only('talk-none'); return; }
    rememberInquiry({token,listing:thread.listing_id,title:thread.title});
    $('talk-title').textContent = thread.title || '남긴 문의';
    const home = $('talk-home');
    home.hidden = !thread.listing_id;
    if (thread.listing_id) home.href = `listing.html?id=${encodeURIComponent(thread.listing_id)}`;
    only('talk-content');
    paint(thread);
  } catch {
    only('talk-none');
    $('talk-none-why').textContent = '지금은 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.';
  }
}
async function refresh() {
  if (!token || busy || document.hidden || $('talk-content').hidden) return;
  try {
    const thread = await callPublicRpc('pf_inquiry_read',{p_token:token});
    if (thread && !busy) paint(thread);
  } catch { /* The next round tries again. */ }
}
$('talk-form').addEventListener('submit',async event => {
  event.preventDefault();
  const field = $('talk-body'), send = $('talk-send'), notice = $('talk-notice'), body = field.value.trim();
  notice.textContent = '';
  if (!body) { notice.textContent = '보낼 말을 적어 주세요.'; field.focus(); return; }
  if (busy) return;
  busy = send.disabled = true;send.textContent = '보내는 중…';
  try {
    const messages = await callPublicRpc('pf_inquiry_write',{p_token:token,p_body:body});
    if (!Array.isArray(messages)) throw new Error('closed');
    field.value = '';
    $('talk').append(bubble(messages.at(-1)));shown = JSON.stringify(messages);
    notice.textContent = '보냈어요. 중개사가 보고 답해요.';
  } catch { notice.textContent = '보내지 못했어요. 적은 말은 그대로 있어요. 잠시 뒤 다시 누르거나 전화해 주세요.'; }
  finally { busy = send.disabled = false;send.textContent = '보내기'; }
});
$('talk-forget').addEventListener('click',() => { forgetInquiry(token); token = null; showList(); });
addEventListener('hashchange',() => { const next = takeTokenFromFragment(); if (next) { token = next; void openThread(); } });
document.addEventListener('visibilitychange',refresh);
setInterval(refresh,REFRESH);
const about = readAbout(new URLSearchParams(location.search),sessionStorage);
// True when the visitor came from a 롯데부동산 page rather than from 잠실살이.
const fromMain = document.referrer.startsWith(`${location.origin}/`) && !document.referrer.startsWith(`${location.origin}/jamsilsari/`);
if (about) $('start-title').textContent = `${about.title} 문의`;
$('start-form').replaceWith(askFields({
  build:values => generalPayload({about,fromMain,...values}),
  send:args => callPublicRpc('pf_submit_inquiry_with_link',args),
  done(next) { if (!next) { only('talk-none'); return; } token = next; void openThread(); },
}));
if (token) void openThread(); else showList();
