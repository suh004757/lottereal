import './adminTextSize.mjs';

const groups = [
  ['', [['dashboard','오늘 할 일']]],
  ['매물', [['properties','우리 매물'],['imported-listings','가져온 매물'],['pf-requests','집 내놓기 요청'],['../jamsilsari/building.html?view=admin','건축물대장 조회']]],
  ['손님', [['inquiries','손님 문의'],['seek-requests','집 구하는 손님'],['match-intros','소개할 손님']]],
];
// Kept one click away so the everyday list stays short; it opens by itself when something inside needs an answer.
const rare = [['joint-listings','공동중개 매물'],['deals','광고했던 매물'],['contract-check.html','계약서 확인'],['member-withdrawals','회원 탈퇴 요청'],['site-feedback','사이트 의견'],
  ['pf-metrics','성과'],['reports','시장 글'],['alert-recipients.html','알림 받는 사람'],['pf-offices','함께하는 중개사무소']];
const tabs = [['dashboard','오늘'],['properties','매물'],['pf-requests','내놓기'],['inquiries','문의']];

export function mountAdminNav(root, { dashboard = false, onLogout } = {}) {
  const make = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const panel = make('nav','shared-admin-nav__panel');
  panel.id = 'admin-navigation-panel';
  panel.setAttribute('aria-label','관리자 메뉴');
  const bottom = make('nav','shared-admin-nav__tabs');
  bottom.setAttribute('aria-label','빠른 메뉴');
  const links = new Map();
  function addLink(root, key, label) {
    const link = make('a','admin-nav__item');
    link.append(make('span','',label), make('span','shared-admin-nav__count'));
    if (key.includes('.html')) link.href = key;
    else if (dashboard) { link.href = `#${key}`; link.dataset.section = key; }
    else link.href = `dashboard.html#${key}`;
    if (!links.has(key)) links.set(key, []);
    links.get(key).push(link);
    root.append(link);
  }
  for (const [label, entries] of groups) {
    const group = make('div','shared-admin-nav__group');
    if (label) group.append(make('p','shared-admin-nav__label',label));
    for (const [key,text] of entries) addLink(group,key,text);
    panel.append(group);
  }
  const more = make('details','shared-admin-nav__more');
  const moreCount = make('span','shared-admin-nav__count');
  const summary = make('summary','','가끔 쓰는 메뉴');
  summary.append(moreCount);
  more.append(summary);
  for (const [key,text] of rare) addLink(more,key,text);
  panel.append(more);
  const pending = new Map();
  for (const [key,text] of tabs) addLink(bottom,key,text);
  const toggle = make('button','shared-admin-nav__toggle','더보기');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls',panel.id);
  toggle.setAttribute('aria-expanded','false');
  bottom.append(toggle);
  const logout = make('button','shared-admin-nav__logout','로그아웃');
  logout.type = 'button';
  logout.addEventListener('click',async () => {
    logout.disabled = true;
    try { await onLogout(); }
    catch { logout.textContent = '로그아웃 다시 시도'; }
    finally { logout.disabled = false; }
  });
  panel.append(logout);
  root.replaceChildren(panel,bottom);
  function open(value, restore = false) {
    toggle.setAttribute('aria-expanded',String(value));
    panel.classList.toggle('is-open',value);
    if (restore) toggle.focus();
  }
  toggle.addEventListener('click',() => {
    const next = toggle.getAttribute('aria-expanded') !== 'true';
    open(next);
    if (next) (panel.querySelector('[aria-current]') || panel.querySelector('a')).focus();
  });
  root.addEventListener('keydown',event => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      event.preventDefault(); open(false,true);
    }
  });
  panel.addEventListener('click',event => {
    if (event.target.closest('a') && toggle.getAttribute('aria-expanded') === 'true') open(false,true);
  });
  function select(key) {
    const current = key === 'report-editor.html' ? 'reports' : key;
    for (const [id,items] of links) for (const link of items) {
      if (id === current) link.setAttribute('aria-current',key === 'report-editor.html' ? 'location' : 'page');
      else link.removeAttribute('aria-current');
    }
    if (rare.some(([id]) => id === current)) more.open = true;
    toggle.classList.toggle('is-current',!tabs.some(([id]) => id === key));
    if (!tabs.some(([id]) => id === key)) toggle.setAttribute('aria-current','location');
    else toggle.removeAttribute('aria-current');
  }
  select(dashboard ? 'dashboard' : location.pathname.split('/').pop());
  return {
    select,
    setPendingCount(key,value) {
      const text = Number.isSafeInteger(value) && value > 0 ? String(value) : '';
      for (const link of links.get(key) || []) link.lastElementChild.textContent = text;
      if (!rare.some(([id]) => id === key)) return;
      if (text && !pending.get(key)) more.open = true;
      pending.set(key,Number(text));
      moreCount.textContent = String([...pending.values()].reduce((sum,count) => sum + count,0) || '');
    },
  };
}
