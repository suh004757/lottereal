const groups = [
  ['', [['dashboard','오늘 할 일']]],
  ['매물', [['properties','매물 관리'],['family-listings.html','내부용 매물 게시판'],['intake.html','글·매물 초안 만들기']]],
  ['손님', [['inquiries','문의 관리'],['pf-requests','집 내놓기 요청'],['pf-intake','대리 접수']]],
  ['잠실살이', [['pf-listings','플랫폼 게시'],['pf-offices','회원 사무소'],['pf-member-queue','중단 대기'],['pf-contracts','계약 관리']]],
  ['자료', [['reports','시장 리포트'],['pf-metrics','채널 지표']]],
];

export function mountAdminNav(root, { dashboard = false, onLogout } = {}) {
  const make = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const toggle = make('button','shared-admin-nav__toggle','메뉴');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls','admin-navigation-panel');
  toggle.setAttribute('aria-expanded','false');
  const current = make('span','shared-admin-nav__current','');
  const bar = make('div','shared-admin-nav__bar','');
  bar.append(toggle,current);
  const panel = make('nav','shared-admin-nav__panel','');
  panel.id = 'admin-navigation-panel';
  panel.setAttribute('aria-label','관리자 메뉴');
  const links = new Map();
  for (const [label,entries] of groups) {
    const group = make('div','shared-admin-nav__group','');
    if (label) group.append(make('p','shared-admin-nav__label',label));
    for (const [key,text] of entries) {
      const link = make('a','admin-nav__item',text);
      if (key.endsWith('.html')) link.href = key;
      else if (dashboard) { link.href = `#${key}`; link.dataset.section = key; }
      else link.href = `dashboard.html#${key}`;
      links.set(key,link);
      group.append(link);
    }
    panel.append(group);
  }
  const logout = make('button','shared-admin-nav__logout','로그아웃');
  logout.type = 'button';
  let pending = false;
  logout.addEventListener('click',async () => {
    if (pending) return;
    pending = true; logout.disabled = true;
    try { await onLogout(); }
    catch { logout.textContent = '로그아웃 다시 시도'; }
    finally { pending = false; logout.disabled = false; }
  });
  panel.append(logout);
  root.replaceChildren(bar,panel);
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
    for (const [id,link] of links) {
      if (id === key) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    current.textContent = key === 'report-editor.html' ? '시장 리포트 편집' : links.get(key)?.textContent || '';
    if (key === 'report-editor.html') links.get('reports').setAttribute('aria-current','location');
  }
  select(dashboard ? 'dashboard' : location.pathname.split('/').pop());
  return {select};
}
