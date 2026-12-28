const PAGE_SIZE = 50;
const ACTIVE_EXCLUDED = '지금 올릴 수 있는 매물이라 손님에게 보이지 않습니다';
const STALE_MESSAGE = '다른 직원이 이 매물을 바꿨습니다. 최신 목록을 다시 불러왔습니다.';

const text = value => String(value ?? '').normalize('NFKC').trim();
const compact = value => text(value).replace(/\s/g, '').toLocaleLowerCase('ko');
const advertisedOn = ad => text(ad?.advertised_on);
const newestFirst = (a, b) => advertisedOn(b).localeCompare(advertisedOn(a)) || text(a?.id).localeCompare(text(b?.id));

export function isPastAdHidden(group) {
  return typeof group?.hidden === 'boolean' ? group.hidden : group?.status === 'not_ours';
}

export function normalizePastAdGroups(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(group => ({
    ...group,
    hidden:isPastAdHidden(group),
    active_excluded:Boolean(group?.active_excluded),
    visibility_version:text(group?.visibility_version),
    candidates:Array.isArray(group?.candidates) ? [...group.candidates].sort(newestFirst) : [],
  })).filter(group => group.id && group.visibility_version && group.candidates.length)
    .sort((a,b) => newestFirst(a.candidates[0],b.candidates[0]) || text(a.id).localeCompare(text(b.id)));
}

export function filterPastAdGroups(groups,{dong,year,dealType,search} = {}) {
  const query = compact(search);
  return groups.filter(group => group.candidates.some(ad => {
    const haystack = compact([ad.dong,ad.lot,ad.deal_type,ad.price_text,ad.source,ad.source_ref].join(' '));
    return (!dong || text(ad.dong) === dong) && (!year || advertisedOn(ad).startsWith(year)) &&
      (!dealType || text(ad.deal_type) === dealType) && (!query || haystack.includes(query));
  }));
}

export function pastAdVisibilityArgs(group,hidden) {
  return {p_group_id:group.id,p_hidden:Boolean(hidden),p_visibility_version:group.visibility_version};
}

function el(tag,value = null,attrs = {}) {
  const node = document.createElement(tag);
  if (value !== null) node.textContent = value;
  for (const [name,attribute] of Object.entries(attrs)) node.setAttribute(name,attribute);
  return node;
}

function fillOptions(select,values,placeholder) {
  const previous = select.value;
  select.replaceChildren(el('option',placeholder,{value:''}),...values.map(value => el('option',value,{value})));
  if (values.includes(previous)) select.value = previous;
}

function monthLabel(value) {
  const match = advertisedOn({advertised_on:value}).match(/^(\d{4})-(\d{2})/);
  return match ? `${match[1]}년 ${Number(match[2])}월 광고` : '광고한 달 미상';
}

export function mountAdminDeals(root,api) {
  const filters = root.querySelector('[data-deal-filters]');
  const stage = root.querySelector('[data-deal-stage]');
  const count = root.querySelector('[data-deal-count]');
  const status = root.querySelector('[data-deal-status]');
  const more = root.querySelector('[data-deal-more]');
  const views = [...root.querySelectorAll('[data-deal-view]')];
  let groups = [], view = 'visible', limit = PAGE_SIZE, busy = false;

  const message = (value,failed = false) => {
    status.textContent = value;
    status.dataset.error = String(failed);
  };
  const setBusy = value => {
    busy = value;
    root.setAttribute('aria-busy',String(value));
    root.querySelectorAll('button,input,select').forEach(node => { node.disabled = value; });
  };
  const query = () => Object.fromEntries(['dong','year','dealType','search'].map(name => [name,filters.elements.namedItem(name).value]));
  const groupInView = group => isPastAdHidden(group) === (view === 'hidden');

  function renderRow(group,currentQuery) {
    const ad = group.candidates.find(candidate => (!currentQuery.year || advertisedOn(candidate).startsWith(currentQuery.year)) &&
      (!currentQuery.dong || text(candidate.dong) === currentQuery.dong) &&
      (!currentQuery.dealType || text(candidate.deal_type) === currentQuery.dealType)) || group.candidates[0];
    const item = el('li',null,{class:'deal-item'});
    const facts = el('div',null,{class:'deal-row'});
    const address = el('strong',text(ad.dong) || '동 미상');
    if (text(ad.lot)) address.append(el('span',` ${text(ad.lot)}`,{class:'deal-lot'}));
    const deal = [text(ad.deal_type),text(ad.price_text)].filter(Boolean).join(' · ') || '거래 형태 미상';
    facts.append(address,el('span',deal),el('time',monthLabel(ad.advertised_on),{datetime:advertisedOn(ad)}));
    const action = el('button',view === 'hidden' ? '다시 보이기' : '숨기기',{type:'button',class:view === 'hidden' ? 'admin-primary' : 'admin-btn admin-btn--ghost'});
    action.addEventListener('click',() => void changeVisibility(group,view !== 'hidden'));
    facts.append(action);
    item.append(facts);
    const customer = el('p',`${text(ad.dong) || '동 미상'} · ${text(ad.deal_type) || '거래 형태 미상'} · ${monthLabel(ad.advertised_on)}`,{class:'deal-public-summary'});
    customer.prepend(el('span','손님에게 보이는 정보',{class:'deal-public-label'}));
    item.append(customer);
    if (group.active_excluded) item.append(el('p',ACTIVE_EXCLUDED,{class:'deal-active-excluded'}));
    if (group.candidates.length > 1) item.append(el('p',`같은 매물 광고 ${group.candidates.length}건`,{class:'deal-group-hint'}));
    return item;
  }

  function render(from = 0) {
    const currentQuery = query();
    const rows = filterPastAdGroups(groups.filter(groupInView),currentQuery);
    if (!from) stage.replaceChildren();
    const items = rows.slice(from,limit).map(group => renderRow(group,currentQuery));
    stage.append(...items);
    if (!rows.length) stage.append(el('li','이 조건에 맞는 매물이 없습니다.',{class:'deal-empty'}));
    const visibleCount = groups.filter(group => !isPastAdHidden(group)).length;
    const hiddenCount = groups.length - visibleCount;
    count.textContent = `보이는 매물 ${visibleCount}건 · 숨긴 매물 ${hiddenCount}건`;
    more.hidden = rows.length <= limit;
    if (from && items.length) { items[0].tabIndex = -1; items[0].focus(); }
  }

  function hydrateFilters() {
    const ads = groups.flatMap(group => group.candidates);
    const values = (key,transform = value => value) => [...new Set(ads.map(ad => transform(text(ad[key]))).filter(Boolean))];
    fillOptions(filters.elements.dong,values('dong').sort((a,b) => a.localeCompare(b,'ko')),'모든 동');
    fillOptions(filters.elements.year,values('advertised_on',value => value.slice(0,4)).sort().reverse(),'모든 연도');
    fillOptions(filters.elements.dealType,values('deal_type').sort((a,b) => a.localeCompare(b,'ko')),'모든 거래');
  }

  async function load() {
    groups = normalizePastAdGroups(await api.rpc('pf_admin_past_ads'));
    hydrateFilters();
    limit = PAGE_SIZE;
    render();
  }

  async function changeVisibility(group,hidden) {
    if (busy) return;
    setBusy(true);
    message(hidden ? '매물을 숨기고 있습니다.' : '매물을 다시 보이게 하고 있습니다.');
    try {
      await api.rpc('pf_admin_set_past_ad_hidden',pastAdVisibilityArgs(group,hidden));
      await load();
      const saved = groups.find(row => row.id === group.id);
      if (!saved || isPastAdHidden(saved) !== hidden) throw new Error('visibility-not-confirmed');
      message(hidden ? '손님에게 보이지 않도록 숨겼습니다.' : '숨김을 해제했습니다.');
    } catch (error) {
      try { await load(); }
      catch { groups = []; stage.replaceChildren(); more.hidden = true; }
      if (error?.code === 'LR691') message(STALE_MESSAGE,true);
      else message('처리 결과를 확인하지 못했습니다. 최신 목록을 확인해 주세요.',true);
    } finally { setBusy(false); }
  }

  views.forEach(tab => tab.addEventListener('click',() => {
    view = tab.dataset.dealView;
    limit = PAGE_SIZE;
    views.forEach(node => node.setAttribute('aria-pressed',String(node === tab)));
    message(''); render();
  }));
  const refilter = () => { limit = PAGE_SIZE; render(); };
  filters.addEventListener('submit',event => event.preventDefault());
  filters.addEventListener('change',event => { if (event.target.name !== 'search') refilter(); });
  filters.elements.search.addEventListener('input',refilter);
  filters.addEventListener('reset',() => requestAnimationFrame(refilter));
  more.addEventListener('click',() => { const from = limit; limit += PAGE_SIZE; render(from); });

  return {async activate() {
    if (busy) return;
    setBusy(true); message('목록을 불러오고 있습니다.');
    try { await load(); message(''); }
    catch { groups = []; stage.replaceChildren(el('li','목록을 불러오지 못했습니다.',{class:'deal-empty'})); more.hidden = true; message('목록을 불러오지 못했습니다. 다시 열어 주세요.',true); }
    finally { setBusy(false); }
  },deactivate() {}};
}
