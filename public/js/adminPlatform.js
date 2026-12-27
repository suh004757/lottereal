import {buildPublicationForm} from './adminPublicationForm.mjs';
import {parseListingText} from './listingTextParser.mjs';
import {canManageRequestStatus,requestStatusMenu} from './adminRequestStatus.mjs';
const tiers = { owner_listed: '소유자 의뢰', site_visit: '방문 확인', tenant_listed: '임차인 의뢰' };
const routes = { '방문': '방문', '전화': '전화' };
const scopes = { unknown: '아직 확인 안 함', exclusive: '우리만', shared: '다른 곳에도' };
const types = { '매매': '매매', '전세': '전세', '월세': '월세', '단기임대': '단기임대' };
const opening = { 'pf-requests':'집 내놓기 요청을 확인합니다', 'pf-listings':'잠실살이에 매물을 올립니다', 'pf-contracts':'계약과 초대를 관리합니다', 'pf-metrics':'광고비와 계약을 기록합니다', 'pf-intake':'전화·방문 접수를 확인합니다' };
const statuses = { new: '새 요청', reviewing: '검토 중', published: '게시됨', rejected: '닫힘' };
const intakeStatuses = { new: '새 접수', reviewed: '확인 완료', converted: '등록 요청으로 전환됨', discarded: '보관 종료' };
const intakeKinds = { listing_offer: '매물 내놓기', seeker: '매물 찾기', other: '원문 확인 필요' };
const intakeUnavailable = '전화·방문 접수 건수를 불러오지 못함';
const channels = { zigbang: '직방', platform: '잠실살이', other: '기타' };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const pageSize = 12;
const failure = '저장됐는지 확인하지 못했습니다. 다시 누르기 전에 목록을 먼저 확인하세요.';

function monthKey(value) {
  const key = String(value || '').slice(0,7);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(key) ? key : '';
}

export function sixMonthKeys(currentMonth) {
  if (!monthKey(currentMonth)) throw new Error('Current month is invalid');
  const [year,month] = currentMonth.split('-').map(Number);
  return Array.from({length:6},(_,index) => {
    const date = new Date(Date.UTC(year,month - 6 + index,1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;
  });
}

export function performanceData(rows, currentMonth) {
  if (!Array.isArray(rows)) throw new Error('Unknown performance data');
  const months = sixMonthKeys(currentMonth).map(month => {
    const found = rows.filter(row => monthKey(row.month) === month);
    return {month, spend: found.length ? found.reduce((sum,row) => sum + Number(row.ad_spend_krw || 0),0) : null,
      contracts: found.length ? found.reduce((sum,row) => sum + Number(row.contracts || 0),0) : null};
  });
  const current = months.at(-1);
  return {months,current:{...current,costPerContract:current.spend !== null && current.contracts > 0 ? Math.round(current.spend/current.contracts) : null}};
}

export function listingPageWithTarget(rows, target, targetId) {
  const page = Array.isArray(rows) ? rows : [];
  if (!target || target.id !== targetId || page.some(row => row.id === targetId)) return page;
  return [target, ...page];
}

function verification(row) {
  if (!Object.hasOwn(tiers, row.tier)) throw new Error('확인 등급을 선택해 주세요.');
  if (!Object.hasOwn(routes, row.intake_channel)) throw new Error('어떻게 연락받았는지 선택하세요.');
  if (!Object.hasOwn(scopes, row.listing_scope)) throw new Error('다른 부동산에도 내놓았는지 선택하세요.');
  if (row.tier === 'tenant_listed' && row.landlord_consent_confirmed !== true) {
    throw new Error('임차인 의뢰는 임대인의 의뢰·동의 확인이 필요합니다.');
  }
  return {
    tier: row.tier, intake_channel: row.intake_channel, listing_scope: row.listing_scope,
    landlord_consent_confirmed: row.landlord_consent_confirmed === true,
    note: null, transaction_type: null
  };
}

export async function recordBatch(rpc, rows, defaults) {
  if (!rows.length) throw new Error('매물을 하나 이상 선택해 주세요.');
  const seen = new Set();
  const payloads = rows.map(row => {
    if (!uuid.test(row.listing_id)) throw new Error('매물을 확인하지 못했습니다. 목록에서 다시 고르세요.');
    if (seen.has(row.listing_id.toLowerCase())) throw new Error('중복 매물이 있습니다.');
    seen.add(row.listing_id.toLowerCase());
    return { listing_id: row.listing_id, ...verification({ ...defaults, ...row }) };
  });
  const results = [];
  for (const payload of payloads) {
    let ok = false;
    try {
      await rpc('admin_record_listing_verification', payload);
      ok = true;
    } catch {
      // A lost response may have committed. Never retry a write automatically.
    }
    results.push({ id: payload.listing_id, ok });
  }
  return results;
}

export function requestDraft(row) {
  return {
    title: `${row.district || ''} ${row.transaction_type || ''}`.trim(),
    district: row.district || '', transactionType: row.transaction_type || '',
    price: row.price_manwon ?? '', deposit: row.deposit_manwon ?? '', monthlyRent: row.monthly_rent_manwon ?? ''
  };
}

export async function linkListingRequest(rpc, requestId, listingId) {
  if (!uuid.test(requestId) || !uuid.test(listingId)) throw new Error('접수 연결 대상을 확인해 주세요.');
  await rpc('pf_admin_link_listing_request', {p_request_id: requestId, p_listing_id: listingId});
}

export function inviteLink(token, base) {
  if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) throw new Error('초대 링크를 표시할 수 없습니다.');
  return new URL(`../jamsilsari/invite.html#${token}`, base).href;
}

// The dashboard never supplies a publication adapter. Isolated tests may inject
// one explicitly; no URL, preference or browser storage can enable this path.
export function createAdminPlatformApi(client, requireAdmin, { publishFixture } = {}) {
  async function rpc(name, args) {
    await requireAdmin();
    if (!client || name === 'admin_publish_listing_request') throw new Error('플랫폼 요청을 사용할 수 없습니다.');
    return unwrap(await client.rpc(name, args));
  }
  async function list(build) {
    await requireAdmin();
    if (!client) throw new Error('플랫폼 요청을 사용할 수 없습니다.');
    return unwrap(await build(client)) || [];
  }
  return {
    rpc, list, async readiness() {
      await requireAdmin();
      const {data,error} = await client.rpc('pf_admin_m1_ready');
      if (['PGRST202','42883','42P01'].includes(error?.code)) return false;
      if (error) throw error;
      return data === true;
    }, canPublish: Boolean(publishFixture),
    async publish(id, values, confirmation) {
      if (!publishFixture) throw new Error('게시 기능을 열기 전에는 새 매물을 올릴 수 없습니다.');
      if (!uuid.test(id) || !Object.hasOwn(types, values.transactionType)) throw new Error('등록 요청을 확인해 주세요.');
      const overrides = Object.fromEntries(['title', 'district', 'transactionType', 'price', 'deposit', 'monthlyRent'].map(key => [key, values[key] ?? '']));
      const verified = { ...verification(confirmation), transaction_type: values.transactionType };
      await requireAdmin();
      return publishFixture('admin_publish_listing_request', { request_id: id, overrides, verification: verified });
    }
  };
}

function unwrap({ data, error }) {
  if (error) throw Object.assign(new Error(failure), { code: error.code });
  return data;
}

function el(tag, text = '', attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function button(text, action, primary = false) {
  const node = el('button', text, { type: 'button', class: primary ? 'admin-primary' : 'admin-btn admin-btn--ghost' });
  if (action) node.addEventListener('click', action);
  return node;
}

function select(name, options, placeholder) {
  const field = el('select', '', { name });
  if (placeholder) field.append(el('option', placeholder, { value: '' }));
  for (const [value, label] of Object.entries(options)) field.append(el('option', label, { value }));
  return field;
}

function input(name, type = 'text', attrs = {}) {
  return el('input', '', { name, type, ...attrs });
}

function label(text, field) {
  const wrapper = el('label');
  wrapper.append(el('span', text), ' ', field);
  return wrapper;
}

function grid(...fields) {
  const node = el('div', '', { class: 'admin-form-grid' });
  node.append(...fields);
  return node;
}

function sectionForm() {
  return el('form', '', { class: 'admin-form' });
}

function disclosure(title, content) {
  const node = el('details');
  node.append(el('summary',title),content);
  return node;
}

function panel(parent, title) {
  const node = el('fieldset','',{class:'pf-ledger-row'});
  node.append(el('legend', title));
  parent.append(node);
  return node;
}

function editingFields({ inherit = false, tenantOnly = false } = {}) {
  const tier = select('tier', tiers, inherit ? '공통 등급 적용' : tenantOnly ? '등급 선택' : null);
  const route = select('intake_channel', routes, inherit ? '위에서 고른 연락 방법 그대로' : '연락 방법을 고르세요');
  const scope = select('listing_scope', scopes, inherit ? '위에서 고른 답 그대로' : null);
  const consent = input('landlord_consent_confirmed', 'checkbox');
  return {
    tier,
    node: grid(
      el('p', '소유자 의뢰는 집주인이 직접 맡긴 집, 방문 확인은 우리가 직접 가서 본 집, 임차인 의뢰는 세입자가 내놓았고 집주인 동의를 확인한 집입니다.'),
      label('확인 등급', tier), label('어떻게 연락받았나요?', route), label('다른 부동산에도 내놓았나요?', scope), label('임대인 의뢰·동의 확인', consent)
    ),
    read: () => ({ ...Object.fromEntries([[tier.name, tier.value], [route.name, route.value], [scope.name, scope.value]].filter(([, value]) => value)), landlord_consent_confirmed: consent.checked })
  };
}

// Explicit mount-time opt-in only. The existing dashboard never supplies it.
export function mountAdminPlatform({ api, openRequest, root = document, enableIntake = false, onAvailabilityChange, onListingPublicationChange } = {}) {
  const views = Object.fromEntries(['pf-requests', 'pf-listings', 'pf-contracts', 'pf-metrics']
    .map(id => [id, root.getElementById(`${id}-body`)]).filter(([,view]) => view));
  const intakeSection = enableIntake === true ? root.getElementById('pf-intake-section') : null;
  if (intakeSection) {
    intakeSection.querySelector(':scope > p')?.remove();
    const intakeBody = el('div', '', { class: 'pf-admin-panel' });
    intakeSection.append(intakeBody);
    views['pf-intake'] = intakeBody;
  }
  const count = root.getElementById('pf-request-count');
  let active = '';
  let secretEpoch = 0;
  let busy = false;
  let loadGeneration = 0;
  let pendingReload = false;
  let targetListingId = '';
  let targetRequestId = '';
  const pages = { 'pf-requests': 0, 'pf-listings': 0, 'pf-contracts': 0, 'pf-metrics': 0, 'pf-intake': 0 };
  const statusesByView = {};
  const content = {};
  const secrets = el('div', '', { 'aria-live': 'polite' });

  function clearInvites() {
    secretEpoch++;
    secrets.replaceChildren();
  }
  window.addEventListener('pagehide', clearInvites);
  if (intakeSection) window.addEventListener('pagehide', () => {
    if (active === 'pf-intake') {
      ++loadGeneration;
      content[active].replaceChildren();
      content[active].removeAttribute('aria-busy');
      message(active, '새로고침으로 접수 목록을 다시 불러와 주세요.');
    }
  });

  for (const [id, view] of Object.entries(views)) {
    statusesByView[id] = el('p', '', { role: 'status' });
    content[id] = el('div');
    const refresh = button('다시 불러오기', () => load(id));
    refresh.hidden = true;
    view.append(refresh, statusesByView[id], content[id]);
  }
  views['pf-contracts']?.insertBefore(secrets, content['pf-contracts']);
  const requestFilter = select('status_filter', statuses);
  requestFilter.addEventListener('change', () => { pages['pf-requests'] = 0; load('pf-requests'); });
  const filterLabel = label('요청 상태', requestFilter);
  filterLabel.hidden = true;
  count.hidden = true;
  views['pf-requests']?.insertBefore(filterLabel, statusesByView['pf-requests']);

  function message(id, text) { statusesByView[id].textContent = text; }

  function paginate(id, length) {
    const page = pages[id];
    const controls = el('p');
    if (page > 0) controls.append(button('이전', () => { pages[id]--; load(id); }));
    controls.append(` ${page + 1} 페이지 `);
    if (length > pageSize) controls.append(button('다음', () => { pages[id]++; load(id); }));
    content[id].append(controls);
  }

  async function load(id, preserveMessage = false) {
    if (!views[id] || id !== active) return;
    if (busy) { pendingReload = true; return; }
    const generation = ++loadGeneration;
    const current = () => generation === loadGeneration && active === id;
    const target = content[id];
    target.replaceChildren();
    const refresh = views[id].querySelector(':scope > button');
    refresh.hidden = true;
    if (id === 'pf-requests') { filterLabel.hidden = true; count.hidden = true; }
    target.setAttribute('aria-busy', 'true');
    if (!preserveMessage) message(id, '불러오는 중…');
    try {
      const ready = await api.readiness();
      if (!current()) return;
      onAvailabilityChange?.(id, ready);
      if (!ready) { message(id, `아직 열지 않은 기능입니다. 열리면 여기서 ${opening[id]}.`); return; }
      refresh.hidden = false;
      refresh.textContent = '다시 불러오기';
      if (id === 'pf-requests') { filterLabel.hidden = false; count.hidden = false; }
      const render = await loaders[id]();
      if (!current()) return;
      if (!preserveMessage) message(id, '');
      render(target);
    } catch {
      if (current()) { refresh.hidden = false; refresh.textContent = '다시 시도'; message(id, preserveMessage
        ? `${statusesByView[id].textContent} 목록을 다시 불러오지 못했습니다.`
        : '데이터를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 로그인하세요.'); }
    } finally {
      if (generation === loadGeneration) target.removeAttribute('aria-busy');
    }
  }

  async function mutate(id, task, success, { reload = true } = {}) {
    if (busy || active !== id || content[id].getAttribute('aria-busy') === 'true') return;
    busy = true;
    const controls = [...views[id].querySelectorAll('button, input, select, textarea')].filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    message(id, '저장 중…');
    let saved = false;
    try {
      const result = await task();
      if (id === 'pf-listings') onListingPublicationChange?.();
      message(id, typeof success === 'function' ? success(result) : success);
      saved = true;
    } catch {
      message(id, failure);
    } finally {
      controls.forEach(control => { control.disabled = control.hasAttribute('data-awaiting-reload'); });
      busy = false;
      if (pendingReload) {
        pendingReload = false;
        await load(active, active === id && saved);
      } else if (saved && reload && active === id) {
        await load(id, true);
      }
    }
  }

  function range(query, id) {
    const from = pages[id] * pageSize;
    return query.range(from, from + pageSize);
  }

  async function requests() {
    const id = 'pf-requests';
    const filter = requestFilter.value;
    // Query new rows separately for an exact count, independent of pagination.
    const [newCount, pageRows, targeted, intakeSummary, statusLinks] = await Promise.all([
      api.list(async db => {
        const { count: total, error } = await db.rpc('admin_list_listing_requests', { status_filter: 'new' }, { count: 'exact', head: true });
        return { data: total, error };
      }),
      api.list(db => range(db.rpc('admin_list_listing_requests', { status_filter: filter }).order('created_at', { ascending: false }).order('id'), id)),
      targetRequestId ? api.list(db => db.rpc('admin_list_listing_requests', { status_filter: null }).eq('id', targetRequestId).maybeSingle()).catch(() => null) : null,
      intakeSection ? api.rpc('admin_count_new_intake_items').then(total =>
        Number.isSafeInteger(total) && total >= 0 ? `전화·방문 접수 ${total}건` : '전화·방문 접수 건수를 불러오지 못함'
      ).catch(() => '전화·방문 접수 건수를 불러오지 못함') : intakeUnavailable,
      canManageRequestStatus(api),
    ]);
    const rows = listingPageWithTarget(pageRows, targeted, targetRequestId);
    return target => {
      count.textContent = `새 요청 ${Number.isInteger(newCount) ? `${newCount}건` : '미확인'} · ${intakeSummary}`;
      if (!rows.length) target.append(el('p', '이 페이지에 등록 요청이 없습니다.'));
      for (const row of rows.slice(0, pageSize)) {
        const card = panel(target, `${row.district} · ${row.transaction_type} · ${statuses[row.status] || '상태 미확인'}`);
        card.dataset.requestId = row.id;
        card.append(el('p', row.property_type || ''));
        const contact = el('div');
        for (const value of [row.address_text,row.owner_role,row.owner_name,row.owner_phone,row.description].filter(Boolean)) contact.append(el('p',value));
        if (contact.childElementCount) card.append(disclosure('요청 상세와 연락처 보기',contact));
        const price = [['가격', row.price_manwon], ['보증금', row.deposit_manwon], ['월 임대료', row.monthly_rent_manwon]].filter(([, value]) => value != null);
        if (price.length) card.append(el('p', price.map(([name, value]) => `${name} ${value}만원`).join(' · ')));
        if (row.reject_reason) card.append(el('p', `닫은 이유: ${row.reject_reason}`));
        if (statusLinks && row.source === 'platform-request') card.append(requestStatusMenu(api,'owner',row.id));
        if (!['new', 'reviewing'].includes(row.status)) continue;
        if (row.status === 'new') card.append(button('확인 시작', () => mutate(id, () => api.rpc('admin_set_listing_request_status', { request_id: row.id, new_status: 'reviewing', reason: null }), '확인을 시작했습니다.')));
        card.append(button('매물로 만들기', () => openRequest({ id: row.id, ownerRole: row.owner_role, draft: requestDraft(row) })));
        const reject = sectionForm();
        const reason = input('reason', 'text', { required: '', maxlength: '300' });
        reject.append(label('닫는 이유 (예: 매물 등록 완료, 의뢰 철회)', reason), el('button', '요청 닫기', { type: 'submit', class: 'admin-btn admin-btn--ghost' }));
        reject.addEventListener('submit', event => {
          event.preventDefault();
          const value = reason.value.trim();
          if (!value) { message(id, '닫는 이유를 입력해 주세요.'); reason.focus(); return; }
          mutate(id, () => api.rpc('admin_set_listing_request_status', { request_id: row.id, new_status: 'rejected', reason: value }), '요청을 닫았습니다.');
        });
        card.append(disclosure('요청 닫기',reject));
      }
      paginate(id, rows.length);
      const selected = target.querySelector(`[data-request-id="${targetRequestId}"]`);
      if (selected) {
        const details = selected.querySelector('details');
        if (details) details.open = true;
        selected.scrollIntoView({block:'start'});
        (details?.querySelector('summary') || selected).focus?.();
      }
      targetRequestId = '';
    };
  }

  async function listings() {
    const id = 'pf-listings';
    const [rows,ownFields,target] = await Promise.all([
      api.list(db => range(db.rpc('admin_list_property_listings', {}).select('id,title,closed_at,created_at').is('closed_at', null).order('created_at', { ascending: false }).order('id'), id)),
      api.rpc('pf_h1_fields_ready').then(value => value === true).catch(() => false),
      targetListingId ? api.list(db => db.rpc('admin_list_property_listings', {}).select('id,title,closed_at,created_at').eq('id',targetListingId).is('closed_at',null).maybeSingle()).catch(() => null) : null
    ]);
    const shown = listingPageWithTarget(rows.slice(0, pageSize),target,targetListingId);
    const history = await Promise.allSettled(shown.map(row => api.rpc('admin_list_listing_verifications', { listing_id: row.id })));
    return target => {
      if (!shown.length) { target.append(el('p', '이 페이지에 진행 중인 매물이 없습니다.')); paginate(id, rows.length); return; }
      shown.forEach((row,index) => {
        const card = panel(target,row.title || '제목 없는 매물');
        card.dataset.listingId = row.id;
        if (history[index].status === 'rejected') { card.append(el('p','올린 기록을 불러오지 못했습니다. 다시 불러와 주세요.')); return; }
        const latest = history[index].value?.[0];
        card.append(el('p',latest ? (tiers[latest.tier] || '잠실살이에서 내림') : '아직 올린 적 없음'));
        const tier = select('tier',tiers), tx = select('transaction_type',{매매:'매매',전세:'전세',월세:'월세'});
        const fields = el('div');
        const refreshForm = () => fields.replaceChildren(buildPublicationForm({rpc:async(name,payload) => ({data:await api.rpc(name,payload)})},{listingId:row.id,tier:tier.value,tx:tx.value,ownFields,onSaved:()=>{ onListingPublicationChange?.(); message(id,'잠실살이에 올렸습니다. 이제 롯데부동산 목록에는 보이지 않습니다.'); load(id, true); }}));
        tier.addEventListener('change',refreshForm); tx.addEventListener('change',refreshForm);
        const details = el('details');
        if (row.id === targetListingId) details.open = true;
        const paste = el('textarea', '', { name: 'paste_text', rows: '4', maxlength: '4000', placeholder: '직방·다방 매물 설명이나 카톡 메시지를 붙여 넣으세요. 이 화면 안에서만 읽고 어디에도 보내지 않습니다.' });
        const pasteStatus = el('p', '', { role: 'status', class: 'pf-paste-status' });
        const fillFromPaste = () => {
          const { tx: guessed, fields: values } = parseListingText(paste.value);
          if (guessed && guessed !== tx.value) { tx.value = guessed; refreshForm(); }
          const form = fields.querySelector('form');
          let filled = 0;
          for (const [name, value] of Object.entries(values)) {
            const control = form?.elements.namedItem(name);
            if (!control || control.value !== '') continue;
            control.value = String(value);
            control.dataset.autofilled = '';
            control.addEventListener('input', () => { delete control.dataset.autofilled; }, { once: true });
            filled += 1;
          }
          form?.dispatchEvent(new Event('input', { bubbles: true }));
          const empty = form ? [...form.elements].filter(c => c.required && c.type !== 'checkbox' && c.value === '').length : 0;
          pasteStatus.textContent = filled
            ? `${filled}칸을 채웠습니다. 노란 칸을 확인하고, 남은 ${empty}칸은 직접 입력해 주세요.`
            : '읽을 수 있는 항목을 찾지 못했습니다. 직접 입력해 주세요.';
        };
        const pasteBox = el('div', '', { class: 'pf-paste' });
        pasteBox.append(label('글 붙여넣기 (선택)', paste), button('붙여넣은 글로 빈칸 채우기', fillFromPaste), pasteStatus);
        details.append(el('summary',latest && latest.tier !== 'withdrawn' ? '올린 내용 고치기' : '올릴 내용 확인하기'),pasteBox,label('확인 등급',tier),label('거래 종류',tx),fields);
        refreshForm(); card.append(details);
        if (latest && latest.tier !== 'withdrawn') {
          const reason = input('unlist_reason','text',{maxlength:'300'});
          card.append(label('내리는 이유 (선택)',reason),button('잠실살이에서 내리기',() => {
            mutate(id,() => api.rpc('admin_unlist_from_platform',{listing_id:row.id,reason:reason.value.trim() || null}),'잠실살이에서 내렸습니다. 롯데부동산 목록에는 다시 보입니다.');
          }));
        }
      });
      paginate(id, rows.length);
      const selected = target.querySelector(`[data-listing-id="${targetListingId}"]`);
      if (selected) {
        selected.scrollIntoView({block:'start'});
        selected.querySelector('summary')?.focus();
        targetListingId = '';
      }
    };
  }

  function displayInvites(entries, epoch) {
    if (active !== 'pf-contracts' || epoch !== secretEpoch) return;
    const links = entries.map(([role, token]) => [role, inviteLink(token, window.location.href)]);
    secrets.replaceChildren(el('p', '초대 링크는 이 화면에 한 번만 표시됩니다. 직접 전달해 주세요. 화면을 떠나면 사라집니다.'));
    for (const [role, url] of links) {
      const field = input('invite', 'text', { readonly: '', autocomplete: 'off' });
      field.value = url;
      secrets.append(label(`${role} 초대 링크`, field), button(`${role} 링크 복사`, async () => {
        try { await navigator.clipboard.writeText(url); if (epoch === secretEpoch) message('pf-contracts', '링크를 복사했습니다.'); }
        catch { if (epoch === secretEpoch) field.select(); }
      }));
    }
    secrets.append(button('초대 링크 숨기기', clearInvites));
  }

  async function contracts() {
    const id = 'pf-contracts';
    const rows = await api.list(db => range(db.from('pf_tenancies').select('id,transaction_type,address_label,start_date,end_date,status,landlord_user_id,tenant_user_id').order('created_at', { ascending: false }).order('id'), id));
    return target => {
      const form = sectionForm();
      const transaction = select('transaction_type', types, '거래 유형 선택');
      transaction.required = true;
      const end = input('end_date', 'date', { required: '' });
      transaction.addEventListener('change', () => {
        end.disabled = transaction.value === '매매';
        end.required = !end.disabled;
        if (end.disabled) end.value = '';
      });
      form.append(el('p', '동·호수 또는 계약서 원문, 주민번호, 계좌번호는 입력하지 마세요.'), grid(
        label('거래 유형 (필수)', transaction), label('표시 주소 (필수)', input('address_label', 'text', { required: '', minlength: '5', maxlength: '200', autocomplete: 'off' })),
        label('계약일 (필수)', input('contract_date', 'date', { required: '' })), label('시작일 (필수)', input('start_date', 'date', { required: '' })), label('종료일 (임대 필수)', end),
        ...[['price_manwon', '가격'], ['deposit_manwon', '보증금'], ['monthly_rent_manwon', '월 임대료']].map(([key, name]) => label(`${name} (만원)`, input(key, 'number', { min: '0', max: String(Number.MAX_SAFE_INTEGER), step: '1' })))
      ), el('button', '계약 생성 및 초대 발급', { type: 'submit', class: 'admin-primary' }));
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(form);
        const payload = {
          listing_id: null, transaction_type: data.get('transaction_type'), address_label: data.get('address_label').trim(),
          contract_date: data.get('contract_date'), start_date: data.get('start_date'), end_date: data.get('end_date') || null
        };
        for (const key of ['price_manwon', 'deposit_manwon', 'monthly_rent_manwon']) payload[key] = data.get(key) === '' ? null : Number(data.get(key));
        if ([...payload.address_label].length < 5 || (payload.end_date && payload.end_date <= payload.start_date)) {
          message(id, '표시 주소는 5자 이상, 종료일은 시작일보다 뒤여야 합니다.'); return;
        }
        clearInvites();
        const epoch = secretEpoch;
        mutate(id, async () => {
          const data = await api.rpc('admin_create_tenancy', { payload });
          displayInvites([['임대인', data.landlord_token], ['임차인', data.tenant_token]], epoch);
        }, '계약을 생성했습니다.');
      });
      if (!rows.length) target.append(el('p', '이 페이지에 계약이 없습니다.'));
      for (const row of rows.slice(0, pageSize)) {
        const card = panel(target, `${row.address_label} · ${row.transaction_type}`);
        card.append(el('p', `${row.start_date} ~ ${row.end_date || '—'} · ${row.status === 'active' ? '진행 중' : '종료'}`));
        if (row.status !== 'active') continue;
        for (const [role, labelText] of [['landlord', '임대인'], ['tenant', '임차인']]) {
          if (row[`${role}_user_id`]) { card.append(el('p', `${labelText} 연결됨`)); continue; }
          card.append(button(`${labelText} 초대 링크 새로 만들기`, () => {
            if (busy || !window.confirm('초대 링크를 새로 만들면 이전 링크는 쓸 수 없습니다. 새로 만들까요?')) return;
            clearInvites();
            const epoch = secretEpoch;
            mutate(id, async () => {
              const token = await api.rpc('admin_reissue_invite', { tenancy_id: row.id, role });
              displayInvites([[labelText, token]], epoch);
            }, '초대 링크를 새로 만들었습니다.');
          }));
        }
        card.append(button('계약 종료', () => {
          if (busy || !window.confirm('이 계약을 종료할까요? 미사용 초대 링크도 무효가 됩니다.')) return;
          clearInvites();
          mutate(id, () => api.rpc('admin_end_tenancy', { tenancy_id: row.id }), '계약을 종료했습니다.');
        }));
      }
      target.append(disclosure('계약 등록',form));
      paginate(id, rows.length);
    };
  }

  async function metrics() {
    const id = 'pf-metrics';
    const currentMonth = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'}).slice(0,7);
    const firstMonth = sixMonthKeys(currentMonth)[0];
    const rows = await api.list(db => db.from('pf_channel_monthly')
      .select('month,channel,ad_spend_krw,contracts,note').gte('month',`${firstMonth}-01`)
      .order('month', { ascending: true }).order('channel'));
    const {months,current} = performanceData(rows,currentMonth);
    const money = value => value === null ? '입력 없음' : `${Number(value).toLocaleString('ko-KR')}원`;
    const countValue = value => value === null ? '입력 없음' : `${value.toLocaleString('ko-KR')}건`;
    return target => {
      const kpis = el('div','',{class:'pf-performance-kpis'});
      for (const [name,value] of [['이번 달 광고비',money(current.spend)],['계약 수',countValue(current.contracts)],['계약 1건당 광고비',current.contracts === 0 ? '계약 0건 · 계산하지 않음' : money(current.costPerContract)]]) {
        const card = el('section','',{class:'pf-performance-kpi'});
        card.append(el('h2',name),el('p',value));
        kpis.append(card);
      }
      target.append(kpis);

      const charts = el('div','',{class:'pf-performance-charts'});
      const chart = (title,key,format) => {
        const section = el('section','',{class:'pf-performance-chart'});
        section.append(el('h2',title));
        const max = Math.max(1,...months.map(row => row[key] ?? 0));
        const bars = el('div','',{class:'pf-performance-bars'});
        for (const row of months) {
          const item = el('div','',{class:`pf-performance-bar${row[key] === null ? ' is-missing' : ''}`});
          const bar = el('span','',{style:`height:${row[key] === null ? 0 : Math.max(4,Math.round(row[key]/max*100))}%`});
          item.append(el('b',row[key] === null ? '입력 없음' : format(row[key])),bar,el('small',row.month.slice(5)));
          bars.append(item);
        }
        section.append(bars);
        return section;
      };
      charts.append(chart('최근 6개월 광고비','spend',value => `${Math.round(value/10000).toLocaleString('ko-KR')}만원`),
        chart('최근 6개월 계약 수','contracts',value => `${value}건`));
      target.append(charts);

      const table = el('table','',{class:'pf-performance-table'});
      const head = el('thead');
      const headRow = el('tr');
      ['월','광고비','계약 수'].forEach(text => headRow.append(el('th',text)));
      head.append(headRow); table.append(head);
      const body = el('tbody');
      for (const row of [...months].reverse()) {
        const tr = el('tr');
        [row.month,money(row.spend),countValue(row.contracts)].forEach(text => tr.append(el('td',text)));
        body.append(tr);
      }
      table.append(body); target.append(table);

      const form = sectionForm();
      const month = input('month', 'month', { required: '', min:firstMonth, max:currentMonth });
      const channel = select('channel', channels);
      const spend = input('ad_spend_krw', 'number', { required: '', min: '0', max: String(Number.MAX_SAFE_INTEGER), step: '1' });
      const contracts = input('contracts', 'number', { required: '', min: '0', max: '2147483647', step: '1' });
      const note = input('note', 'text', { maxlength: '1000' });
      month.value = currentMonth;
      channel.value = 'zigbang';
      const loadExisting = () => {
        const existing = rows.find(row => monthKey(row.month) === month.value && row.channel === channel.value);
        spend.value = existing?.ad_spend_krw ?? '';
        contracts.value = existing?.contracts ?? '';
        note.value = existing?.note ?? '';
      };
      channel.addEventListener('change',loadExisting);
      month.addEventListener('change',loadExisting);
      loadExisting();
      form.append(el('p', '전에 적은 값이 있으면 불러옵니다. 지난달 숫자는 월을 바꿔서 적으세요.'), grid(
        label('월', month), label('채널', channel), label('광고비 (원, 필수)', spend),
        label('계약 수 (필수)', contracts), label('메모 (개인정보 제외)', note)
      ), el('button', '숫자 저장', { type: 'submit', class: 'admin-primary' }));
      form.addEventListener('submit', event => {
        event.preventDefault();
        const chosen = month.value;
        if (!months.some(row => row.month === chosen)) { message(id, '최근 6개월 안의 월을 골라 주세요.'); month.focus(); return; }
        mutate(id, () => api.rpc('admin_set_channel_monthly', {
          month: `${chosen}-01`, channel: channel.value, ad_spend_krw: Number(spend.value),
          contracts: Number(contracts.value), note: note.value.trim() || null
        }), chosen === currentMonth ? '이번 달 숫자를 저장했습니다.' : `${chosen} 숫자를 저장했습니다.`);
      });
      target.append(disclosure('이번 달 숫자 적기',form));
    };
  }

  async function intake() {
    const id = 'pf-intake';
    const rows = await api.rpc('admin_list_intake_items', { page_offset: pages[id] * pageSize });
    if (!Array.isArray(rows)) throw new Error(failure);
    return target => {
      if (!rows.length) target.append(el('p', '이 페이지에 전화·방문 접수가 없습니다.'));
      for (const row of rows.slice(0, pageSize)) {
        const kind = Object.hasOwn(intakeKinds, row.kind) ? intakeKinds[row.kind] : '종류 미확인';
        const status = Object.hasOwn(intakeStatuses, row.status) ? intakeStatuses[row.status] : '상태 미확인';
        const card = panel(target, `${kind} · ${status}`);
        const received = new Date(row.created_at);
        card.append(el('p', [Number.isFinite(received.getTime()) ? received.toLocaleString('ko-KR') : '', row.intake_channel].filter(Boolean).join(' · ')));
        const fields = { transaction_type: '거래 유형', district: '지역', price_manwon: '가격 (만원)',
          deposit_manwon: '보증금 (만원)', monthly_rent_manwon: '월 임대료 (만원)', available_from: '입주 가능일' };
        for (const [key, name] of Object.entries(fields)) {
          const value = row.parsed?.[key];
          if (typeof value === 'string' || Number.isSafeInteger(value)) card.append(el('p', `${name}: ${value}`));
        }
        const details = el('details');
        details.append(el('summary', '원문 및 연락처 보기'));
        if (row.contact_name || row.contact_phone) details.append(el('p', [row.contact_name, row.contact_phone].filter(Boolean).join(' · ')));
        details.append(el('p', row.raw_text ?? '보관 기한이 지난 원문은 표시하지 않습니다.', { style: 'white-space: pre-wrap; overflow-wrap: anywhere' }));
        card.append(details);
        if (row.status !== 'new' || !uuid.test(row.id)) continue;
        function mark(newStatus, confirmation) {
          if (!window.confirm(confirmation)) return;
          mutate(id, async () => {
            card.querySelectorAll('button').forEach(control => control.setAttribute('data-awaiting-reload', ''));
            await api.rpc('admin_set_intake_status', { item_id: row.id, new_status: newStatus });
          }, '접수 상태를 저장했습니다.');
        }
        card.append(button('확인 완료', () => mark('reviewed', '이 접수를 확인 완료로 표시할까요?')),
          button('보관 종료', () => mark('discarded', '이 접수의 보관을 종료할까요? 원문은 보관 기한에 따라 정리됩니다.')));
      }
      paginate(id, rows.length);
    };
  }

  const loaders = { 'pf-requests': requests, 'pf-listings': listings, 'pf-contracts': contracts, 'pf-metrics': metrics, 'pf-intake': intake };

  return {
    activate(id) {
      if (id !== active) {
        if (active === 'pf-contracts') clearInvites();
        if (active === 'pf-requests') { content[active].replaceChildren(); count.textContent = intakeSection ? '전화·방문 접수 건수를 불러오지 못함' : intakeUnavailable; }
        if (active === 'pf-intake' && intakeSection) content[active].replaceChildren();
        if (views[active]) content[active].removeAttribute('aria-busy');
        ++loadGeneration;
      }
      active = id;
      return load(id);
    },
    refreshRequests: () => load('pf-requests'),
    selectRequest(id) { targetRequestId = uuid.test(id) ? id : ''; },
    selectListing(id) { targetListingId = uuid.test(id) ? id : ''; },
    prepareRequestFields(container, ownerRole) {
      const fields = editingFields({ tenantOnly: true });
      fields.tier.required = api.canPublish;
      if (ownerRole === '거주 임차인') {
        fields.tier.value = 'tenant_listed';
        fields.tier.disabled = true;
      }
      container.replaceChildren(fields.node);
      return fields.read;
    }
  };
}
