import {formatManwonAmount} from './utils/propertyPrice.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

const TRANSACTIONS = {sale: '매매', jeonse: '전세', monthly: '월세'};
const STATUSES = {checking: '확인 중', available: '소개 가능', closed: '거래 끝'};
const CONSENTS = {unchecked: '아직 확인 안 함', allowed: '집주인이 허락함', denied: '허락하지 않음'};
const METHODS = {phone: '전화', text: '문자', written: '서면'};
const FAILURE = '처리하지 못했습니다. 입력 내용을 확인하고 다시 시도해 주세요.';
const UNKNOWN = '저장됐는지 확인하지 못했습니다. 다시 누르면 목록을 먼저 확인합니다.';

function el(tag, text = '', attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined) node.setAttribute(name, String(value));
  }
  return node;
}

function option(value, text) { return el('option', text, {value}); }
function select(name, choices, value = '') {
  const control = el('select', '', {name});
  for (const [key, label] of Object.entries(choices)) control.append(option(key, label));
  control.value = value;
  return control;
}
function input(name, type = 'text', value = '', attrs = {}) {
  const control = el('input', '', {name, type, ...attrs});
  control.value = value ?? '';
  return control;
}
function field(label, control, {required = false, help = ''} = {}) {
  const wrap = el('label', '', {class: 'joint-ledger__field'});
  const heading = el('span', label);
  if (required) {
    heading.append(el('small', ' 필수', {class: 'admin-required'}));
    control.setAttribute('required', '');
  }
  wrap.append(heading, control);
  if (help) {
    const id = `joint-help-${Math.random().toString(36).slice(2)}`;
    control.setAttribute('aria-describedby', id);
    wrap.append(el('small', help, {id, class: 'joint-ledger__help'}));
  }
  return wrap;
}
function text(value) { return String(value ?? '').trim(); }
function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
}
function today() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
function displayDate(value) {
  if (!value) return '없음';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00+09:00`);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', dateStyle: 'medium'}).format(date) : String(value);
}
function priceLine(row) {
  if (row.transaction_type === 'sale' && row.sale_price != null) return formatManwonAmount(row.sale_price);
  if (row.transaction_type === 'jeonse' && row.deposit != null) return formatManwonAmount(row.deposit);
  if (row.transaction_type === 'monthly' && row.deposit != null && row.monthly_rent != null) {
    return `보증금 ${formatManwonAmount(row.deposit) || '없음'} / 월세 ${formatManwonAmount(row.monthly_rent)}`;
  }
  return '금액 미입력';
}
function values(form) {
  const result = {};
  for (const control of form.elements) {
    if (!control.name) continue;
    result[control.name] = control.type === 'checkbox' ? control.checked : control.value;
  }
  return result;
}
function payload(raw) {
  const result = {
    transaction_type: raw.transaction_type,
    neighborhood: text(raw.neighborhood),
    name: text(raw.name),
    sale_price: numberOrNull(raw.sale_price),
    deposit: numberOrNull(raw.deposit),
    monthly_rent: numberOrNull(raw.monthly_rent),
    source_office: text(raw.source_office),
    received_on: raw.received_on || null,
    status: raw.status,
    area: numberOrNull(raw.area),
    floor: text(raw.floor) || null,
    move_in: text(raw.move_in) || null,
    source_phone: text(raw.source_phone) || null,
    memo: text(raw.memo) || null,
    consent: raw.consent,
    consent_on: raw.consent === 'allowed' ? raw.consent_on || null : null,
    consent_method: raw.consent === 'allowed' ? raw.consent_method || null : null,
    photo_allowed: raw.photo_allowed === true,
  };
  const invalidNumber = [result.sale_price, result.deposit, result.monthly_rent].some(Number.isNaN);
  if (!Object.hasOwn(TRANSACTIONS, result.transaction_type) || !result.neighborhood || !result.name ||
      !result.source_office || !result.received_on || !Object.hasOwn(STATUSES, result.status) ||
      !Object.hasOwn(CONSENTS, result.consent) || invalidNumber) throw new Error('필수 항목과 금액을 확인해 주세요.');
  if (Number.isNaN(result.area) || result.area === 0) throw new Error('면적은 숫자로 적어 주세요.');
  if (result.transaction_type === 'sale' && result.sale_price === null) throw new Error('매매 금액을 적어 주세요.');
  if (result.transaction_type === 'jeonse' && result.deposit === null) throw new Error('전세 보증금을 적어 주세요.');
  if (result.transaction_type === 'monthly' && (result.deposit === null || result.monthly_rent === null)) throw new Error('월세 보증금과 월세를 적어 주세요.');
  if (result.transaction_type === 'sale') { result.deposit = null; result.monthly_rent = null; }
  if (result.transaction_type === 'jeonse') { result.sale_price = null; result.monthly_rent = null; }
  if (result.transaction_type === 'monthly') result.sale_price = null;
  if (result.consent === 'allowed' && result.consent_on > today()) throw new Error('허락받은 날짜는 오늘까지만 고를 수 있습니다.');
  if (result.consent === 'allowed' && (!result.consent_on || !Object.hasOwn(METHODS, result.consent_method))) throw new Error('공개를 허락받은 날짜와 방법을 적어 주세요.');
  return result;
}
function publication(row) {
  if (row.hidden_at) return {allowed: false, reason: '숨긴 매물입니다. 다시 쓰려면 복원해 주세요.'};
  if (row.listing_id) return {allowed: false, reason: ''};
  if (row.consent !== 'allowed') return {allowed: false, reason: '집주인이 공개를 허락하면 손님에게 보낼 화면을 만들 수 있습니다.'};
  if (row.status !== 'available') return {allowed: false, reason: '상태를 소개 가능으로 바꾸면 손님에게 보낼 화면을 만들 수 있습니다.'};
  return {allowed: true, reason: ''};
}

export function mountAdminJointLedger({root, client, onPrefill, onOpenListing, onLoad} = {}) {
  const host = root?.querySelector ? (root.matches?.('[data-admin-joint-ledger]') ? root : root.querySelector('[data-admin-joint-ledger]')) : null;
  if (!host || !client?.rpc) return {load: async () => {}, search: () => 0, count: () => 0, openForm() {}, showReviews() {}};
  const status = el('p', '', {class: 'admin-message joint-ledger__message', role: 'status', 'aria-live': 'polite', tabindex: '-1', hidden: ''});
  const filters = el('div', '', {class: 'admin-listing-filters joint-ledger__filters', 'aria-label': '공동중개 매물 찾기'});
  const statusFilter = select('joint_status', {all: '전체 상태', checking: '확인 중', available: '소개 가능', closed: '거래 끝', review: '공개 재확인 필요', hidden: '숨긴 매물'}, 'all');
  filters.append(field('상태', statusFilter));
  const list = el('ul', '', {class: 'admin-listing-cards joint-ledger__list', 'aria-label': '공동중개 매물 목록'});
  const add = el('details', '', {class: 'joint-ledger__details'});
  const addToggle = el('summary', '받은 매물 기록하기');
  const addEditor = el('div');
  add.append(addToggle, addEditor);
  host.replaceChildren(add, filters, status, list);
  let sharing = {offices: [], shares: []};
  let rows = [], loading = false, mutation = false, query = '', resultsOnly = false;
  let rendered = new Map();
  const pendingSaves = new Map();
  const pendingActions = new Set();

  async function call(name, args) {
    const {data, error} = await client.rpc(name, args);
    if (error) throw Object.assign(new Error(FAILURE), {code: error.code ?? ''});
    return data;
  }
  async function readRows() {
    const result = await call('pf_admin_joint_list');
    if (!Array.isArray(result)) throw new Error('목록 형식을 확인하지 못했습니다.');
    return result;
  }
  async function readSharing() {
    const result = await call('pf_admin_joint_offices');
    if (!Array.isArray(result?.offices) || !Array.isArray(result?.shares)) throw new Error(FAILURE);
    return result;
  }
  async function changeState(name, args, isApplied) {
    const key = JSON.stringify([name, args]);
    const check = () => isApplied().catch(() => { throw new Error(UNKNOWN); });
    if (pendingActions.has(key)) {
      const applied = await check();
      pendingActions.delete(key);
      if (applied) return;
    }
    try {
      await call(name, args);
    } catch (error) {
      if (!saveResultUnknown(error)) throw error;
      pendingActions.add(key);
      if (!await check()) throw new Error('목록에 바꾼 내용이 없습니다. 다시 눌러 주세요.');
      pendingActions.delete(key);
    }
  }
  function setHidden(id, hidden) {
    return changeState('pf_admin_joint_set_hidden', {p_id: id, p_hidden: hidden}, async () => {
      const row = (await readRows()).find(item => item.id === id);
      if (!row) throw new Error(UNKNOWN);
      return Boolean(row.hidden_at) === hidden;
    });
  }
  function setShared(id, office, on) {
    return changeState('pf_admin_joint_share', {p_id: id, p_office: office, p_on: on}, async () => {
      const {shares} = await readSharing();
      return shares.some(share => share.joint_id === id && share.office_id === office) === on;
    });
  }
  async function save(id, p_values) {
    const matches = (row, values) => Object.entries(values).every(([key, value]) =>
      typeof value === 'number' ? row[key] != null && Number(row[key]) === value : row[key] === value);
    async function check({before, values}) {
      const latest = await readRows().catch(() => null);
      if (!latest) throw new Error(UNKNOWN);
      return latest.find(row => (id ? row.id === id : !before.has(row.id)) && matches(row, values));
    }
    const previous = pendingSaves.get(id);
    if (previous) {
      const found = await check(previous);
      pendingSaves.delete(id);
      if (found && matches(p_values, previous.values)) return;
      // The first try was saved after all: put later edits on that row, not on a second one.
      if (found && !id) {
        await call('pf_admin_joint_save', {p_id: found.id, p_values});
        return;
      }
    }
    const baseline = id ? [] : await readRows().catch(() => null);
    if (!baseline) throw new Error('목록을 읽지 못해 새 매물을 보내지 않았습니다. 다시 눌러 주세요.');
    try {
      await call('pf_admin_joint_save', {p_id: id, p_values});
    } catch (error) {
      if (!saveResultUnknown(error)) throw error;
      const attempt = {before: new Set(baseline.map(row => row.id)), values: p_values};
      pendingSaves.set(id, attempt);
      const found = await check(attempt);
      if (!found) throw new Error('목록에 저장한 내용이 없습니다. 다시 눌러 주세요.');
      pendingSaves.delete(id);
    }
  }
  function message(value, kind = '') {
    status.textContent = value;
    status.hidden = !value;
    if (kind) status.dataset.status = kind; else delete status.dataset.status;
  }
  function setBusy(value) {
    mutation = value;
    host.setAttribute('aria-busy', String(value));
  }
  async function mutate(task, success, form) {
    if (mutation) return;
    setBusy(true);
    message('저장 중…');
    try {
      await task();
      message(success, 'success');
      await load(true, Boolean(form));
    } catch (error) {
      message(error.message || FAILURE, 'error');
      if (!form || (form.contains(document.activeElement) && form.getClientRects().length)) status.focus();
    } finally { setBusy(false); }
  }
  function addPriceFields(grid, row) {
    const sale = field('매매 금액(만원)', input('sale_price', 'number', row.sale_price, {min: '0', step: '1'}), {required: true});
    const deposit = field('보증금(만원)', input('deposit', 'number', row.deposit, {min: '0', step: '1'}), {required: true});
    const monthly = field('월세(만원)', input('monthly_rent', 'number', row.monthly_rent, {min: '0', step: '1'}), {required: true});
    const update = () => {
      sale.hidden = row.transaction_type !== 'sale';
      deposit.hidden = !['jeonse', 'monthly'].includes(row.transaction_type);
      monthly.hidden = row.transaction_type !== 'monthly';
    };
    grid.append(sale, deposit, monthly);
    return update;
  }
  function editForm(row) {
    const form = el('form', '', {class: 'joint-ledger__form', 'aria-label': row.id ? `${row.name} 수정` : '받은 매물 기록하기', novalidate: ''});
    const grid = el('div', '', {class: 'joint-ledger__form-grid'});
    const transaction = select('transaction_type', TRANSACTIONS, row.transaction_type || 'sale');
    row.transaction_type = transaction.value;
    grid.append(
      field('거래 종류', transaction, {required: true}),
      field('동네', input('neighborhood', 'text', row.neighborhood, {required: '', maxlength: '80'}), {required: true}),
      field('단지나 건물 이름', input('name', 'text', row.name, {required: '', maxlength: '120'}), {required: true})
    );
    const updatePrices = addPriceFields(grid, row);
    updatePrices();
    transaction.addEventListener('change', () => { row.transaction_type = transaction.value; updatePrices(); });
    grid.append(
      field('준 부동산', input('source_office', 'text', row.source_office, {required: '', maxlength: '120'}), {required: true}),
      field('받은 날짜', input('received_on', 'date', row.received_on, {required: ''}), {required: true}),
      field('상태', select('status', STATUSES, row.status || 'checking'), {required: true}),
      field('전용면적(㎡)', input('area', 'number', row.area, {min: '0', step: '0.01'})),
      field('층', input('floor', 'text', row.floor, {maxlength: '40'})),
      field('입주', input('move_in', 'text', row.move_in, {maxlength: '80'})),
      field('부동산 전화번호', input('source_phone', 'tel', row.source_phone, {maxlength: '30', autocomplete: 'off'}))
    );
    const memo = el('textarea', '', {name: 'memo', rows: '3', maxlength: '500'});
    memo.value = row.memo ?? '';
    grid.append(field('메모', memo, {help: '집주인 이름, 전화번호, 상세 주소는 적지 마세요.'}));
    const consent = select('consent', CONSENTS, row.consent || 'unchecked');
    const consentOn = field('허락받은 날짜', input('consent_on', 'date', row.consent_on, {max: today()}));
    const consentMethod = field('허락받은 방법', select('consent_method', {'':'선택', ...METHODS}, row.consent_method || ''));
    const toggleConsent = () => { consentOn.hidden = consent.value !== 'allowed'; consentMethod.hidden = consent.value !== 'allowed'; };
    consent.addEventListener('change', toggleConsent);
    grid.append(field('공개 허락', consent, {required: true}), consentOn, consentMethod);
    const photo = input('photo_allowed', 'checkbox');
    photo.checked = row.photo_allowed === true;
    grid.append(field('사진 공개 허락', photo));
    toggleConsent();
    const actions = el('div', '', {class: 'joint-ledger__form-actions'});
    actions.append(el('button', '저장', {type: 'submit', class: 'admin-primary'}));
    form.append(grid, actions);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (mutation) return;
      let p_values;
      const draft = JSON.stringify(values(form));
      try { p_values = payload(JSON.parse(draft)); }
      catch (error) { message(error.message, 'error'); status.focus(); return; }
      mutate(async () => {
        await save(row.id ?? null, p_values);
        if (!row.id && JSON.stringify(values(form)) === draft) {
          const focus = form.contains(document.activeElement) && form.getClientRects().length;
          add.open = false;
          addEditor.replaceChildren(editForm({}));
          if (focus) addToggle.focus();
        }
      }, '공동중개 매물을 저장했습니다.', form);
    });
    return form;
  }
  addEditor.append(editForm({}));
  const ANSWERS = {ours: '보고 있습니다', not_ours: '자기 매물이 아니라고 답했습니다'};
  // Stays out of sight until another office has joined.
  function sharePanel(row, given) {
    const offices = row.hidden_at ? [] : sharing.offices.filter(office => !given.some(share => share.office_id === office.id));
    if (!given.length && !offices.length) return null;
    const panel = el('details', '', {class: 'joint-ledger__details'});
    panel.append(el('summary', given.length ? `가입한 사무소와 함께 보기 (${given.length}곳)` : '가입한 사무소와 함께 보기'),
      el('p', '그 사무소에는 거래 종류, 동네, 금액, 면적, 상태만 보입니다. 건물 이름, 메모, 전화번호, 손님 정보는 보이지 않습니다.'));
    for (const share of given) {
      const line = el('p', `${share.office_name}: ${ANSWERS[share.answer] ?? '그 사무소의 확인을 기다립니다'}${share.last_seen ? ` (마지막으로 본 날 ${displayDate(share.last_seen)})` : ''} `);
      const stop = el('button', '그만 보여 주기', {type: 'button', class: 'admin-btn admin-btn--ghost', 'aria-label': `${share.office_name}에 그만 보여 주기`});
      stop.addEventListener('click', () => mutate(() => setShared(row.id, share.office_id, false), `${share.office_name}에 더 보이지 않습니다.`));
      line.append(stop);
      panel.append(line);
    }
    if (offices.length) {
      const same = offices.find(office => text(office.name) === text(row.source_office));
      const office = select('share_office', {'': '사무소 고르기', ...Object.fromEntries(offices.map(item => [item.id, item.name]))}, same?.id ?? '');
      const start = el('button', '이 매물 함께 보기', {type: 'button', class: 'admin-primary'});
      start.addEventListener('click', () => {
        const chosen = offices.find(item => item.id === office.value);
        if (!chosen) { message('함께 볼 사무소를 골라 주세요.', 'error'); office.focus(); return; }
        mutate(() => setShared(row.id, chosen.id, true), `${chosen.name}에 보냈습니다. 그 사무소가 맞다고 답하면 자세한 내용이 보입니다.`);
      });
      const buttons = el('div', '', {class: 'joint-ledger__form-actions'});
      buttons.append(start);
      panel.append(field('이 매물을 준 사무소', office), buttons);
    }
    return panel;
  }
  function card(row, given) {
    const item = el('li', '', {class: `joint-ledger__card${row.hidden_at ? ' is-hidden' : ''}`});
    const main = el('div', '', {class: 'admin-listing-detail joint-ledger__summary'});
    const flags = el('div', '', {class: 'joint-ledger__flags'});
    flags.append(el('span', `공동중개, ${STATUSES[row.status] ?? row.status}`, {class: `admin-listing-pill admin-listing-pill--${row.status === 'available' && !row.hidden_at ? 'on' : 'off'}`}));
    if (row.hidden_at) flags.append(el('span', '숨김', {class: 'admin-listing-pill admin-listing-pill--off'}));
    if (row.needs_review) flags.append(el('span', '공개 허락 재확인 필요', {class: 'admin-listing-pill admin-listing-pill--due'}));
    main.append(flags, el('strong', `${TRANSACTIONS[row.transaction_type] ?? row.transaction_type} ${priceLine(row)}`, {class: 'admin-listing-price'}),
      el('h2', `${row.neighborhood || '동네 미입력'} ${row.name || '이름 미입력'}`),
      el('p', `${row.source_office || '준 부동산 미입력'}, 받은 날 ${displayDate(row.received_on)}`),
      el('p', `공개 허락: ${CONSENTS[row.consent] ?? '아직 확인 안 함'}${row.consent === 'allowed' ? ` (${displayDate(row.consent_on)}, ${METHODS[row.consent_method] ?? ''})` : ''}, 사진 ${row.photo_allowed ? '허락함' : '허락 안 함'}`));
    const actions = el('div', '', {class: 'joint-ledger__actions'});
    const publish = publication(row);
    // Show the button only when it works; otherwise say what is still needed.
    if (publish.allowed) {
      const publishButton = el('button', '손님에게 보낼 화면 만들기', {type: 'button', class: 'admin-primary'});
      publishButton.addEventListener('click', () => onPrefill?.(row));
      actions.append(publishButton);
    } else if (publish.reason) actions.append(el('span', publish.reason, {class: 'joint-ledger__reason'}));
    if (row.listing_id) {
      const open = el('button', '만든 화면 고치기', {type: 'button', class: 'admin-primary'});
      open.addEventListener('click', () => onOpenListing?.(row.listing_id, row));
      actions.append(open);
    }
    const hide = el('button', row.hidden_at ? '복원' : '숨기기', {type: 'button', class: 'admin-btn admin-btn--ghost'});
    hide.addEventListener('click', () => mutate(() => setHidden(row.id, !row.hidden_at), row.hidden_at ? '공동중개 매물을 복원했습니다.' : '공동중개 매물을 숨겼습니다.'));
    actions.append(hide);
    const details = el('details', '', {class: 'joint-ledger__details'});
    details.append(el('summary', '내용 수정'), editForm({...row}));
    const share = sharePanel(row, given);
    item.append(main, actions, details);
    if (share) item.append(share);
    return item;
  }
  function render(keepCards = false) {
    // The search box above the list looks through every kind of listing, whatever is chosen here.
    const chosen = query ? 'all' : statusFilter.value;
    const shown = rows.filter(row => {
      const matchesText = !query || [row.neighborhood, row.name, row.source_office].some(value => text(value).toLocaleLowerCase('ko-KR').includes(query));
      const matchesStatus = chosen === 'review' ? row.needs_review : chosen === 'all' ? !row.hidden_at : chosen === 'hidden' ? Boolean(row.hidden_at) : !row.hidden_at && row.status === chosen;
      return matchesText && matchesStatus;
    });
    const next = new Map();
    const cards = shown.map(row => {
      const given = sharing.shares.filter(share => share.joint_id === row.id);
      const key = JSON.stringify([row, row.hidden_at ? [] : sharing.offices, given]);
      const prior = rendered.get(row.id);
      const node = keepCards && prior?.key === key ? prior.node : card(row, given);
      next.set(row.id, {key, node});
      return node;
    });
    if (!keepCards || !rendered.size) list.replaceChildren(...cards);
    else {
      // Leave unchanged cards in place so another open form keeps both text and focus.
      const kept = new Set(cards);
      for (const child of [...list.children]) if (!kept.has(child)) child.remove();
      cards.forEach((node, index) => {
        const current = list.children[index];
        if (node !== current) list.insertBefore(node, current ?? null);
      });
    }
    rendered = next;
    if (!shown.length && !resultsOnly) list.append(el('li', rows.length ? '조건에 맞는 공동중개 매물이 없습니다.' : '아직 적어 둔 공동중개 매물이 없습니다.', {class: 'joint-ledger__empty'}));
    return shown.length;
  }
  statusFilter.addEventListener('change', () => render());
  async function load(keepMessage = false, keepCards = false) {
    if (loading) return;
    loading = true;
    list.setAttribute('aria-busy', 'true');
    if (!keepMessage) message('공동중개 매물을 불러오는 중…');
    try {
      rows = await readRows();
      // Sharing is extra: without it the listings above still work.
      const found = rows.length ? await readSharing().catch(() => null) : null;
      sharing = found ?? {offices: [], shares: []};
      render(keepCards || mutation);
      if (!keepMessage) message('');
      onLoad?.();
    } catch (error) {
      if (!keepMessage) message(error.message || '공동중개 매물을 불러오지 못했습니다.', 'error');
      if (!keepCards && !mutation) { list.replaceChildren(); rendered.clear(); }
    } finally {
      loading = false;
      list.removeAttribute('aria-busy');
    }
  }
  return {
    load,
    count: () => rows.filter(row => !row.hidden_at).length,
    // While searching, only the matches are shown, next to the other listings.
    search(value = '') {
      const next = text(value).toLocaleLowerCase('ko-KR');
      if (next !== query || resultsOnly !== Boolean(next)) { query = next; resultsOnly = Boolean(next); render(); }
      add.hidden = resultsOnly;
      filters.hidden = resultsOnly || !rows.length;
      return list.querySelectorAll('.joint-ledger__card').length;
    },
    openForm() {
      add.open = true;
      addEditor.querySelector('[name=transaction_type]')?.focus();
    },
    showReviews() { query = ''; resultsOnly = false; statusFilter.value = 'review'; render(); },
  };
}
