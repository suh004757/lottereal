const groups = [
  ['', [['dashboard','오늘 할 일'],['properties','우리 매물'],['inquiries','손님 문의'],['member-withdrawals','회원 탈퇴 요청'],['reports','시장 글'],['pf-metrics','성과'],['alert-recipients.html','카카오 알림 받는 사람']]],
  ['준비 중', [['pf-requests','집 내놓기 요청'],['pf-intake','전화·방문 접수'],['pf-contracts','계약 관리'],['pf-offices','함께하는 중개사무소'],['pf-member-queue','확인이 필요한 매물']]],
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
  let mainGroup;
  let preparationGroup;
  let preparationLabel;
  for (const [label,entries] of groups) {
    const preparing = label === '준비 중';
    const group = make(preparing ? 'details' : 'div','shared-admin-nav__group','');
    if (preparing) {
      group.open = false;
      const summary = make('summary','shared-admin-nav__label','');
      const text = make('span','','준비 중');
      const count = make('span','shared-admin-nav__count','');
      count.setAttribute('data-admin-preparation-count','');
      summary.append(text,count);
      group.append(summary);
      preparationGroup = group;
      preparationLabel = count;
    } else {
      mainGroup = group;
      if (label) group.append(make('p','shared-admin-nav__label',label));
    }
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
  const pendingCounts = new Map();
  function renderPreparationCount() {
    // 위 메뉴로 옮겨진 기능은 준비 중 건수에 넣지 않는다.
    const total = [...pendingCounts].reduce((sum, [key, value]) =>
      preparationGroup.contains(links.get(key.split(':')[0])) ? sum + value : sum, 0);
    preparationLabel.textContent = total > 0 ? `${total}건` : '';
  }
  function setPendingCount(key, value) {
    pendingCounts.set(key, Number.isSafeInteger(value) && value > 0 ? value : 0);
    renderPreparationCount();
  }
  function setFeatureAvailable(key, available) {
    const link = links.get(key);
    if (!link || !preparationGroup.contains(link)) return;
    if (available) { mainGroup.append(link); renderPreparationCount(); }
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
    current.textContent = key === 'report-editor.html' ? '시장 글 편집' : links.get(key)?.textContent || '';
    if (key === 'report-editor.html') links.get('reports').setAttribute('aria-current','location');
  }
  select(dashboard ? 'dashboard' : location.pathname.split('/').pop());
  return {select,setPendingCount,setFeatureAvailable};
}
