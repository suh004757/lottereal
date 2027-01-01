import './adminTextSize.mjs';

const BUILDING = '../jamsilsari/building.html?view=admin';
// Work is sorted by what it is about, and every place says in one line what it is for.
// [key, name, what it is for, icon, screens]; a screen is [key, name, what it does].
const areas = [
  ['dashboard','오늘 할 일','지금 처리할 것만','M4 5h16v15H4zM4 10h16M8 3v4M16 3v4',[]],
  ['properties','매물','올리기, 고치기, 내리기','M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',[
    ['properties','우리 매물','지금 손님에게 보이는 매물을 관리해요.'],
    ['pf-requests','집 내놓기 요청','집주인이 팔거나 세놓고 싶다고 보낸 집이에요.'],
  ]],
  ['inquiries','손님','문의 답하기, 집 소개','M4 5h16v11H9l-5 4z',[
    ['inquiries','모든 손님','문의한 손님, 집 구하는 손님, 집 보기 약속이에요.'],
    ['match-intros','소개할 손님','조건이 맞는 매물이 있는 손님이에요.'],
  ]],
  ['tools','업무 도구','건축물대장, 계약서 확인','M5 4h14v16H5zM9 8h6M9 12h6M9 16h3',[
    [BUILDING,'건축물대장 조회','주소로 면적, 층, 사용승인일을 찾아요.'],
    ['contract-check.html','계약서 확인','숫자가 맞는지, 특약에 다시 볼 말이 있는지 찾아요.'],
  ]],
  ['site','사이트 운영','방문자, 시장 글, 의견','M4 19h16M7 16v-5M12 16V6M17 16v-8',[
    ['pf-metrics','성과','방문자, 광고비, 계약 수를 봐요.'],
    ['reports','시장 글','올라간 글과 초안을 봐요.'],
    ['site-feedback','사이트 의견','손님이 남긴 의견을 읽어요.'],
    ['deals','광고했던 매물','지난 광고를 잠실살이에 보일지 정해요.'],
  ]],
  ['people','사무소와 회원','함께하는 사무소, 알림','M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-4 3-6 6-6s6 2 6 6M16 11a3 3 0 1 0-1-6M16 14c3 0 6 2 6 6',[
    ['pf-offices','함께하는 중개사무소','사무소를 등록하고 직원을 초대해요.'],
    ['alert-recipients.html','알림 받는 사람','새 문의를 카카오톡으로 받을 사람을 정해요.'],
    ['member-withdrawals','회원 탈퇴 요청','탈퇴를 신청한 회원을 확인해요.'],
  ]],
  ['all','전체','','M4 7h16M4 12h16M4 17h16',[]],
];
// These stay out of the tabs until something has arrived; 오늘 할 일 and alerts lead to them too.
const WHEN_USED = ['pf-requests','match-intros'];
const DAILY = ['dashboard','properties','inquiries'];
const areaOf = new Map(areas.flatMap(([area,,,,screens]) => screens.map(([key]) => [key,area])));
areaOf.set('report-editor.html','site');
areaOf.set('pf-member-queue','properties');

const make = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const line = document.createElementNS('http://www.w3.org/2000/svg','path');
  line.setAttribute('d',path);
  svg.append(line);
  return svg;
}

// Someone who only came to post one home sees that job and the way back, not the admin menus.
export function mountSimpleScreen(search = location.search) {
  if (new URLSearchParams(search).get('simple') !== '1') return false;
  document.body.classList.add('admin-simple-screen');
  const bar = make('nav','admin-simple-bar');
  bar.setAttribute('aria-label','화면 바꾸기');
  for (const [text,href] of [['손님 화면','../jamsilsari/index.html'],['사무소 화면','../jamsilsari/office.html'],['관리자 화면','dashboard.html#dashboard']]) {
    const link = make('a','',text);
    link.href = href;
    bar.append(link);
  }
  document.querySelector('.admin-main').prepend(bar);
  return true;
}

export function mountAdminNav(root, { dashboard = false, onLogout, onAddListing } = {}) {
  const main = document.querySelector('.admin-main,.alert-admin-main');
  const counts = new Map();
  const used = new Set();
  let current = '';
  const badges = new Map();
  const areaLinks = new Map();

  function screenLink(key, cls) {
    const link = make('a',`admin-nav__item ${cls}`);
    if (key.includes('.html')) link.href = key;
    else if (dashboard) { link.href = `#${key}`; link.dataset.section = key; }
    else link.href = `dashboard.html#${key}`;
    return link;
  }
  function badge(keys) {
    const node = make('span','shared-admin-nav__count');
    for (const key of keys) badges.set(key,[...(badges.get(key) || []),{node,keys}]);
    return node;
  }

  const bar = make('nav','shared-admin-nav__tabs');
  bar.setAttribute('aria-label','관리자 메뉴');
  for (const [area,label,help,path,screens] of areas) {
    if (area === 'site') bar.append(make('p','shared-admin-nav__label','롯데부동산 관리자'));
    const link = screenLink(area,'shared-admin-nav__area');
    link.dataset.area = area;
    // Phones have room for the daily work and one door to everything else.
    if (!DAILY.includes(area)) link.classList.add(area === 'all' ? 'is-phone-only' : 'is-wide-only');
    const keys = area === 'all' ? areas.filter(([id]) => !DAILY.includes(id)).flatMap(([,,,,list]) => list.map(([key]) => key)) : screens.map(([key]) => key);
    const text = make('span','shared-admin-nav__text');
    const name = make('span','shared-admin-nav__name');
    // The phone bar is narrow: "오늘 할 일" is written "오늘" there.
    const [short,...rest] = area === 'dashboard' ? label.split(' ') : [label];
    name.append(short);
    if (rest.length) name.append(make('span','shared-admin-nav__rest',` ${rest.join(' ')}`));
    name.append(badge(keys));
    text.append(name);
    if (help) text.append(make('span','shared-admin-nav__help',help));
    link.append(icon(path),text);
    areaLinks.set(area,link);
    bar.append(link);
  }
  const add = make(dashboard ? 'button' : 'a','shared-admin-nav__add');
  const addName = make('span','');
  addName.append(make('span','shared-admin-nav__rest','매물 '),'올리기');
  add.append(icon('M12 5v14M5 12h14'),addName);
  if (dashboard) { add.type = 'button'; add.addEventListener('click',() => onAddListing?.()); }
  else add.href = 'dashboard.html#properties';
  areaLinks.get('properties').after(add);
  root.replaceChildren(bar);

  function logoutButton() {
    const logout = make('button','shared-admin-nav__logout','로그아웃');
    logout.type = 'button';
    logout.addEventListener('click',async () => {
      logout.disabled = true;
      try { await onLogout(); }
      catch { logout.textContent = '로그아웃 다시 시도'; }
      finally { logout.disabled = false; }
    });
    return logout;
  }
  root.append(logoutButton());

  const tabs = make('nav','admin-area-tabs');
  tabs.hidden = true;
  if (main) {
    main.prepend(tabs);
    // Built once so the page router can listen to every link from the start.
    for (const [area,label,,,screens] of areas) for (const [key,text] of screens) {
      const link = screenLink(key,'admin-area-tabs__item');
      link.dataset.area = area;
      link.dataset.areaLabel = label;
      link.dataset.screen = key;
      link.append(make('span','',text),badge([key]));
      tabs.append(link);
    }
  }
  function cards(screens) {
    const list = make('ul','admin-cards');
    for (const [key,text,help] of screens) {
      const link = screenLink(key,'admin-cards__item');
      const name = make('strong','',text);
      name.append(badge([key]));
      link.append(name,make('span','admin-cards__help',help));
      const item = make('li','');
      item.append(link);
      list.append(item);
    }
    return list;
  }
  for (const box of document.querySelectorAll('[data-admin-cards]')) {
    const wanted = box.dataset.adminCards;
    if (wanted !== 'all') { box.append(cards(areas.find(([id]) => id === wanted)[4])); continue; }
    for (const [area,label,,,screens] of areas) if (screens.length && !DAILY.includes(area)) {
      const group = make('section','admin-cards__group');
      group.dataset.area = area;
      group.append(make('h2','',label),cards(screens));
      box.append(group);
    }
    const out = logoutButton();
    out.classList.add('admin-cards__logout');
    box.append(out);
  }

  function select(key) {
    current = key;
    const area = areaOf.get(key) || (areaLinks.has(key) ? key : 'dashboard');
    for (const [id,link] of areaLinks) {
      const active = id === area || (id === 'all' && !DAILY.includes(area));
      if (active) link.setAttribute('aria-current',id === key ? 'page' : 'location');
      else link.removeAttribute('aria-current');
    }
    let shown = 0;
    for (const link of tabs.children) {
      const screen = link.dataset.screen;
      link.hidden = link.dataset.area !== area || areaOf.get(key) !== area ||
        (dashboard && WHEN_USED.includes(screen) && screen !== key && !used.has(screen));
      if (link.hidden) { link.removeAttribute('aria-current'); continue; }
      shown += 1;
      tabs.setAttribute('aria-label',`${link.dataset.areaLabel} 화면`);
      if (link.dataset.screen === key) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    // One screen needs no tabs.
    tabs.hidden = shown < 2;
  }
  select(dashboard ? 'dashboard' : location.pathname.split('/').pop());
  return {
    select,
    setUsed(key,value) {
      if (value === used.has(key)) return;
      if (value) used.add(key); else used.delete(key);
      select(current);
    },
    setPendingCount(key,value) {
      counts.set(key,Number.isSafeInteger(value) && value > 0 ? value : 0);
      for (const {node,keys} of badges.get(key) || []) {
        const sum = keys.reduce((total,id) => total + (counts.get(id) || 0),0);
        node.textContent = sum ? String(sum) : '';
        if (sum) node.setAttribute('aria-label',`확인할 것 ${sum}건`);
        else node.removeAttribute('aria-label');
      }
    },
  };
}
