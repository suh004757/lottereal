import {el} from './shared.mjs';
import {myInquiries} from './inquiryThread.mjs';

const PAGE = 'inquiry.html';
let panel = null, chat = null, opener = null;

function close() {
  panel.hidden = true;
  document.body.classList.remove('ask-open');
  const float = document.querySelector('.ask-float');
  if (float && myInquiries().length) float.textContent = '내 문의 보기';
  (opener?.isConnected ? opener : float)?.focus();
}
// The window borrows its markup from inquiry.html, so there is one conversation screen to keep.
async function build() {
  const [response,{mountInquiry}] = await Promise.all([fetch(PAGE),import('./inquiryChat.mjs')]);
  if (!response.ok) throw new Error('unavailable');
  const card = new DOMParser().parseFromString(await response.text(),'text/html').querySelector('.status-card');
  card.querySelector('.status-intro').remove();
  card.removeAttribute('aria-labelledby');
  const styles = el('link',null,{rel:'stylesheet',href:'request-status.css'});
  const ready = new Promise(done => { styles.onload = styles.onerror = done; });
  document.head.append(styles);await ready;
  const shut = el('button','닫기',{type:'button'}), bar = el('header');
  shut.addEventListener('click',close);
  bar.append(el('h2','문의하기',{id:'ask-panel-title'}),shut);
  panel = el('section',null,{class:'ask-panel',role:'dialog','aria-labelledby':'ask-panel-title',tabindex:'-1',hidden:''});
  panel.append(bar,document.adoptNode(card));
  document.body.append(panel);
  chat = mountInquiry(panel);
  panel.addEventListener('keydown',event => {
    if (event.key === 'Escape') close();
    // Enter sends, as in a messenger. Korean letters still being composed are left alone.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.id === 'talk-body') {
      event.preventDefault();panel.querySelector('#talk-send').click();
    }
  });
}
export async function openPanel(from,token) {
  opener = from;
  if (!panel) await build();
  const mine = myInquiries();
  panel.hidden = false;
  document.body.classList.add('ask-open');
  chat.open(token || (mine.length === 1 ? mine[0].token : null));
  panel.focus();
}
export function showAll() { chat.open(); panel.focus(); }
