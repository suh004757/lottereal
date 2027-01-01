import {BRAND_NAME} from './brand.mjs';
import {ENABLE_SIGN_IN} from './config.mjs';
import {SAFE_CONTACT_TEL,getPhoneButtonLabel} from '../../js/utils/contactPhone.mjs';
import {isListingId} from './platformListings.mjs';
import {clearBuildingTransfers} from '../../js/buildingTransfer.mjs';
import {myInquiries} from './inquiryThread.mjs';
export const $ = (selector, root = document) => root.querySelector(selector);
export function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}
export const link = (text,href,classes = '') => el('a',text,{href,class:classes});
export function callLink(label = '전화 문의') { return link(getPhoneButtonLabel(label), SAFE_CONTACT_TEL, 'button primary'); }
export function failureCallAfter(message) {
  const wrapper = el('div',null,{hidden:''});
  wrapper.append(callLink());
  message.after(wrapper);
  return wrapper;
}
export function listingLink(id) { return `listing.html?id=${encodeURIComponent(id)}`; }
// Which screens to offer is a display hint only; the database decides what each account can do.
const OFFICE_HINT = 'jamsilsari:office';
const SESSION = 'jamsilsari-member-session';
export const hasSession = () => {try {return Boolean(localStorage.getItem(SESSION));} catch {return false;}};
export const isStaff = () => {try {return JSON.parse(localStorage.getItem(SESSION))?.user?.app_metadata?.role === 'admin';} catch {return false;}};
// Opens the admin screen; without an admin session yet, Google is asked once on the way.
export const adminLink = (text,place = '',classes = '') => link(text,`../admin/login.html?from=jamsilsari${place}`,classes);
export const sessionUser = () => {try {return JSON.parse(localStorage.getItem(SESSION))?.user?.id ?? null;} catch {return null;}};
// Another tab may sign out or change accounts while this one still shows the previous person's data.
export function guardAccountScreen() {
  const shown = sessionUser();
  const check = () => {if (sessionUser() !== shown) {clearBuildingTransfers();$('#main').replaceChildren();location.reload();}};
  addEventListener('storage',event => {if (event.key === null || event.key === SESSION) check();});
  addEventListener('pageshow',event => {if (event.persisted) check();});
  document.addEventListener('visibilitychange',() => {if (!document.hidden) check();});
}
export function guardIntakeAccount(getMemberClient) {
  const owner = sessionUser();
  let current = true;
  function check(id = sessionUser()) {
    if (current && id !== owner) {
      current = false;
      clearBuildingTransfers();
      const main = $('#main');
      main.querySelector('form')?.reset();
      main.replaceChildren();
      location.reload();
    }
    return current;
  }
  addEventListener('storage',event => {if (event.key === null || event.key === SESSION) check();});
  addEventListener('pageshow',event => {if (event.persisted) check();});
  document.addEventListener('visibilitychange',() => {if (!document.hidden) check();});
  if (ENABLE_SIGN_IN) void getMemberClient().then(client => {
    client.auth?.onAuthStateChange?.((event, session) => {
      if (event !== 'INITIAL_SESSION') check(session?.user?.id ?? null);
    });
    check();
  }).catch(() => {});
  return {owner,check};
}
// Signing out on a shared device must not leave a private request link in the tab.
export async function signOutHere(client) {
  await requireResult(client.auth.signOut({scope:'local'}));
  rememberOffice(false);
  clearBuildingTransfers();
  try {sessionStorage.removeItem('jamsilsari.request-status');} catch { /* Nothing was kept. */ }
}
export function rememberOffice(belongs) {
  try {if (belongs) localStorage.setItem(OFFICE_HINT,'1');else localStorage.removeItem(OFFICE_HINT);} catch { /* The switch is only a shortcut. */ }
}
export function paintViewSwitch(current = 'visitor') {
  const staff = isStaff();
  let belongs = staff;
  try {belongs ||= localStorage.getItem(OFFICE_HINT) === '1';} catch { /* No shortcut without storage. */ }
  $('.view-switch')?.remove();
  if (!belongs || !hasSession()) return;
  const bar = el('nav',null,{class:'view-switch','aria-label':'화면 바꾸기'}), row = el('div',null,{class:'wrap'});
  const visitor = link('손님 화면','index.html'), office = link(staff ? '사무소 화면' : '중개사무소 화면','office.html');
  (current === 'office' ? office : visitor).setAttribute('aria-current','true');
  row.append(visitor,office);
  if (staff) row.append(adminLink('관리자 화면'));
  bar.append(row);$('.site-head').before(bar);
}
export function paintAuthLink(signedIn) {
  const authLink = $('[data-auth-link]');
  if (!authLink || !ENABLE_SIGN_IN || document.body.dataset.page === 'login') return;
  authLink.textContent = signedIn ? '내 계정' : '로그인';
  authLink.href = signedIn ? 'me.html#account' : `login.html?return=${encodeURIComponent(location.pathname + location.search)}`;
  authLink.hidden = false;
}
export async function changeAccount(client,target) {
  await signOutHere(client);
  location.replace(`login.html?return=${encodeURIComponent(target)}&switch=1`);
}
const ASK_PAGES = new Set(['index','complex','me','guide','building','terms']);
// A phone opens a full page, because its keyboard would cover a small window.
function paintAsk() {
  if (!ASK_PAGES.has(document.body.dataset.page)) return;
  document.body.classList.add('has-ask');
  document.body.append(link(myInquiries().length ? '내 문의 보기' : '문의하기','inquiry.html','ask-float'));
}
// A computer keeps the page in view and opens the conversation in a window at the corner.
function askInWindow() {
  const wide = matchMedia('(min-width:900px) and (min-height:600px) and (pointer:fine)');
  let opening = false;
  document.addEventListener('click',async event => {
    const target = event.target.closest?.('a[href^="inquiry.html"]');
    if (!target || !wide.matches || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (opening) return;
    opening = true;
    try {
      const {openPanel,showAll} = await import('./inquiryPanel.mjs');
      if (target.closest('.ask-panel')) showAll();
      else await openPanel(target,target.hash.slice(1));
    } catch { location.assign(target.href); }
    finally { opening = false; }
  });
}
export function shell() {
  paintAsk();
  askInWindow();
  $('[data-brand]').textContent = BRAND_NAME;
  const title = document.title || $('h1').textContent;
  document.title = title.endsWith(BRAND_NAME) ? title : `${title} | ${BRAND_NAME}`;
  const first = $('.site-head nav a[href="index.html"]');
  if (first) {
    const towns = link('단지 시세','index.html#towns','wide-only');
    if (document.body.dataset.page === 'complex') towns.setAttribute('aria-current','page');
    first.after(towns);
  }
  paintAuthLink(hasSession());
  if (ENABLE_SIGN_IN) paintViewSwitch();
}
export function readIds(kind) {
  try {
    const value = JSON.parse(localStorage.getItem(`jamsilsari:${kind}`) || '[]');
    return Array.isArray(value) ? [...new Set(value.filter(isListingId))] : [];
  } catch { return []; }
}
export function saveIds(kind, ids) {
  try { localStorage.setItem(`jamsilsari:${kind}`,JSON.stringify(ids)); return true; }
  catch { return false; }
}
export function setMessage(text) { const box = $('#message'); if (box) box.textContent = text; }
export function unavailable() { return el('p','지금은 볼 수 없는 매물입니다.'); }
export async function requireResult(request) {
  const {data,error} = await request;
  if (error) throw error;
  return data;
}
