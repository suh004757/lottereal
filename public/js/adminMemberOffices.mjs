// Phase 2 admin tabs: 회원 사무소 (offices, registry, invites) and 중단 대기 (paused ads, reports, deal notices).
// Every call goes through the P2-M1 RPCs; until those exist the tabs say the DB is pending.

import {OFFICE_ROLES,roleTable} from './officeRoles.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

const MISSING = ['PGRST202', '42883', '42P01'];
const FAILURE = '저장하지 못했습니다. 내용을 확인한 뒤 다시 시도하세요.';
const UNKNOWN = '저장 결과를 확인하지 못했습니다. 기록을 확인한 뒤 다시 진행하세요.';
const READ_FAILED = '목록을 읽지 못했습니다. 다시 누르면 먼저 기록을 확인합니다.';
const EARLIER_SAVED = '앞서 보낸 내용은 저장됐습니다. 목록을 다시 열어 확인하세요.';
const PHONE = /^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$/;
const DATE = /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validDate = value => DATE.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const JOIN_STATUS = {new:'새 신청',checking:'확인 중',invited:'초대 보냄',declined:'거절함'};
const JOIN_PAGE_SIZE = 25;
const PHONE_HELP = '공공 기록에 나온 번호를 적으세요. 신청서에 적힌 번호를 옮기지 마세요.';

export function operatorVisitArgs(listingId, values, today) {
  const visited_on = values.visited_on;
  const visitor = typeof values.visitor === 'string' ? values.visitor.trim() : '';
  const scope = typeof values.scope === 'string' ? values.scope.trim() : '';
  if (typeof listingId !== 'string' || !UUID.test(listingId) || !validDate(today) || !validDate(visited_on) || visited_on > today || !visitor || visitor.length > 30 || !scope || scope.length > 300) throw new Error('현장방문일·확인자·확인 범위를 확인해 주세요.');
  return {listing_id:listingId,visit:{visited_on,visitor,scope}};
}

export function registryReviewReasons(office, now = Date.now()) {
  if (office.status === 'left') return [];
  const reasons = [];
  const checked = Date.parse(office.registry_checked_at);
  const today = new Date(now + 9 * 3600000).toISOString().slice(0,10);
  if (!Number.isFinite(checked) || checked > now) reasons.push('등록 확인 기록 없음 또는 날짜 확인 필요');
  else if (now - checked > 7 * 86400000) reasons.push('등록 확인 후 7일 경과');
  if (!REGISTRY_STATUS.includes(office.registry_status) || office.registry_status === '미확인') reasons.push('등록 상태 미확인');
  if (office.sanction_type && (!validDate(office.sanction_from) ||
    (office.sanction_to && (!validDate(office.sanction_to) || office.sanction_to < office.sanction_from)) ||
    (!office.sanction_reviewed_at && (!office.sanction_to || office.sanction_to >= today)))) reasons.push('행정처분 기간 또는 검토 확인 필요');
  return reasons;
}

export const OFFICE_STATUS = { invited: '초대 중', active: '매물 올릴 수 있음', suspended: '잠시 멈춤', left: '탈퇴' };
export const REGISTRY_STATUS = ['영업', '휴업', '폐업', '등록취소', '미확인'];
export const REGISTRY_SOURCE = { land_seoul: '서울부동산정보광장 화면', registrar: '등록관청 확인', seoul_api: '서울 열린데이터' };
export const ROLE_CHECK = { land_seoul: '서울부동산정보광장 직원 명단', registrar: '등록관청에 물어봄', certificate: '자격증 원본을 봄(사본은 받지 않음)' };
export const ROLES = OFFICE_ROLES;
export const PAUSE_SOURCE = {
  report: '신고', mandate_withdrawn: '의뢰 철회', deal_completed: '거래완료 확인',
  authority_notice: '관청의 위반 의심·계약 체결 통보', registry: '사무소 등록 상태', admin: '운영자 판단'
};
const STATUS_TEXT = { active: '게시 중', paused: '임시 중단', unlisted: '내림', completed: '거래완료' };

export function officePayload(values) {
  const text = key => String(values[key] ?? '').trim();
  const payload = {
    registration_no: text('registration_no'), office_name: text('office_name'), address: text('address'),
    representative: text('representative'), registered_phone: text('registered_phone'),
    documents_checked: values.documents_checked === true, representative_checked: values.representative_checked === true
  };
  if (payload.registration_no.length < 5) throw new Error('중개사무소 등록번호를 확인해 주세요.');
  if (payload.office_name.length < 2 || payload.address.length < 5 || payload.representative.length < 2) {
    throw new Error('사무소명·소재지·대표자를 등록증과 같게 적어 주세요.');
  }
  if (!PHONE.test(payload.registered_phone)) throw new Error('등록관청에 신고된 전화번호를 02-000-0000 형식으로 적어 주세요.');
  if (!payload.documents_checked || !payload.representative_checked) {
    throw new Error('공공 기록으로 사무소를 확인하고, 그곳에 나온 번호로 대표자에게 전화한 뒤 등록해 주세요.');
  }
  return payload;
}

export function fillOfficeJoin(form, row) {
  for (const name of ['registration_no','office_name']) form.elements[name].value = row[name];
}

export function registryArgs(officeId, values) {
  const status = values.registry_status, source = values.source;
  const type = String(values.sanction_type ?? '').trim();
  if (!REGISTRY_STATUS.includes(status) || !Object.hasOwn(REGISTRY_SOURCE, source)) throw new Error('등록 상태와 확인 경로를 골라 주세요.');
  if (!type && (values.sanction_from || values.sanction_to)) throw new Error('행정처분 종류를 적어 주세요.');
  if (type && !DATE.test(values.sanction_from ?? '')) throw new Error('행정처분 시작일을 적어 주세요.');
  if (values.sanction_to && (!DATE.test(values.sanction_to) || values.sanction_to < values.sanction_from)) {
    throw new Error('행정처분 종료일을 확인해 주세요.');
  }
  return { office_id: officeId, registry_status: status, source, sanction_type: type || null,
    sanction_from: type ? values.sanction_from : null, sanction_to: type && values.sanction_to ? values.sanction_to : null,
    note: String(values.note ?? '').trim() || null };
}

// What the office card says about whether its ads can show (mirrors pf_office_open).
export function officeStanding(office, today) {
  if (office.status !== 'active') return { open: false, text: `${OFFICE_STATUS[office.status] ?? office.status} — 매물이 공개되지 않습니다.` };
  if (!office.registry_checked_at) return { open: false, text: '등록 상태를 아직 확인하지 않았습니다.' };
  if (office.registry_status !== '영업') return { open: false, text: `등록 상태 ${office.registry_status} — 매물이 공개되지 않습니다.` };
  if (office.sanction_type && !(office.sanction_to && office.sanction_to < today)) {
    const suspension = office.sanction_type.includes('업무정지');
    if (suspension && office.sanction_from <= today) return { open: false, text: `업무정지 중(${office.sanction_from}~${office.sanction_to ?? '종료일 미상'}) — 매물이 공개되지 않습니다.` };
    if (!office.sanction_reviewed_at) return { open: false, text: `행정처분(${office.sanction_type}) 검토 전 — 매물이 공개되지 않습니다.` };
  }
  const age = Math.floor((Date.parse(`${today}T00:00:00+09:00`) - Date.parse(office.registry_checked_at)) / 86400000);
  return { open: true, text: age > 7 ? '공개 중. 등록 확인이 7일 넘어 새 매물은 올릴 수 없습니다.' : '공개 중' };
}

// The queue row in plain words, most urgent first in the caller's ordering.
export function orderQueue(rows) {
  const when = row => {
    const instant = Date.parse(row.notice_received_at);
    return Number.isFinite(instant) ? instant : Infinity;
  };
  return [...rows].sort((a,b) => when(a) === when(b) ? 0 : when(a) < when(b) ? -1 : 1);
}

export function queueLine(row, now = Date.now()) {
  const parts = [STATUS_TEXT[row.status] ?? row.status];
  if (row.status === 'paused') parts.push(`사유: ${PAUSE_SOURCE[row.status_source] ?? row.status_source}${row.status_reason ? ` (${row.status_reason})` : ''}`);
  let urgent = false;
  if (row.notice_received_at) {
    const hours = Math.floor((now - Date.parse(row.notice_received_at)) / 3600000);
    urgent = hours >= 48;
    const received = new Date(row.notice_received_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
    parts.push(`계약 체결 통보 접수: ${received}`, '해당 광고는 통보받은 날부터 3일 이내 삭제해야 합니다. 담당 사무소의 최초 수령일과 공개 목록·상세·검색 노출 중단 여부를 확인하세요.');
  }
  if (Number(row.open_reports) > 0) parts.push(`처리 안 한 신고 ${row.open_reports}건`);
  const days = Math.floor((now - Date.parse(row.last_confirmed_at)) / 86400000);
  if (row.status === 'active' && days >= 25) parts.push(`마지막 확인 ${days}일 전 — 재확인 필요`);
  return { text: parts.join(' · '), urgent, canResume: row.status === 'paused' && !row.notice_received_at };
}

export function officeInviteLink(token, base) {
  if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) throw new Error('초대 링크를 표시할 수 없습니다.');
  return new URL(`../jamsilsari/office-invite.html#${token}`, base).href;
}

function seoulToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
}

function el(tag, text = '', attrs = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}
function field(labelText, control) {
  const wrap = el('label');
  wrap.append(el('span', labelText), control);
  return wrap;
}
function input(name, attrs = {}) { return el('input', '', { name, type: 'text', ...attrs }); }
function choice(name, options, placeholder) {
  const node = el('select', '', { name });
  if (placeholder) node.append(el('option', placeholder, { value: '' }));
  for (const [value, text] of Array.isArray(options) ? options.map(v => [v, v]) : Object.entries(options)) node.append(el('option', text, { value }));
  return node;
}
function check(name, text) {
  const box = el('input', '', { name, type: 'checkbox' });
  const wrap = el('label');
  wrap.append(box, el('span', text));
  return wrap;
}
function values(form) {
  const out = {};
  for (const control of form.elements) {
    if (!control.name) continue;
    out[control.name] = control.type === 'checkbox' ? control.checked : control.value;
  }
  return out;
}
function local(iso) {
  return iso ? new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }) : '없음';
}

export function mountMemberOffices({ client, requireAdmin, root = document, base = location.href, onJoinChanged }) {
  const views = { 'pf-offices': root.getElementById('pf-offices-body'), 'pf-member-queue': root.getElementById('pf-member-queue-body') };
  if (!views['pf-offices'] || !views['pf-member-queue']) return { activate() {} };
  const status = {}, content = {};
  for (const [id, view] of Object.entries(views)) {
    status[id] = el('p', '', { role: 'status' });
    content[id] = el('div');
    view.append(status[id], content[id]);
  }
  const retry = {};
  for (const [id, view] of Object.entries(views)) {
    retry[id] = el('button','다시 시도',{type:'button',hidden:''});
    retry[id].addEventListener('click',() => load(id));
    status[id].after(retry[id]);
  }
  const secrets = el('div', '', { 'aria-live': 'polite' });
  views['pf-offices'].insertBefore(secrets, content['pf-offices']);
  const pending = new Map();
  let active = '', generation = 0, busy = false, joinOffset = 0, focusJoins = false, finishedOnly = false, joinsOnlyRoute = false;
  window.addEventListener('pagehide', () => { generation++; secrets.replaceChildren();content['pf-offices'].replaceChildren(); });
  window.addEventListener('pageshow', event => {if (event.persisted && active === 'pf-offices') void load(active);});

  async function call(name, args, filter) {
    await requireAdmin();
    const query = client.rpc(name, args);
    const { data, error } = await (filter ? filter(query) : query);
    if (error) { const failure = new Error(FAILURE); failure.code = error.code; throw failure; }
    return data;
  }

  async function readList(name, args, filter) {
    try {
      const rows = await call(name,args,filter);
      if (Array.isArray(rows)) return rows;
    } catch { /* An unreadable list does not tell us whether the write landed. */ }
    throw new Error(READ_FAILED);
  }

  async function persist(key, args, write, check, prepare) {
    const previous = pending.get(key);
    if (previous) {
      const saved = await previous.recorded();
      pending.delete(key);
      if (saved) {
        if (previous.args !== JSON.stringify(args)) throw new Error(EARLIER_SAVED);
        return;
      }
    }
    const before = await prepare?.();
    try { await write(); }
    catch (error) {
      if (!saveResultUnknown(error)) throw error;
      const recorded = () => check(before);
      pending.set(key,{args:JSON.stringify(args),recorded});
      const saved = await recorded();
      if (!saved) throw new Error(FAILURE);
      pending.delete(key);
    }
  }

  async function act(id, task, done, unknown = UNKNOWN) {
    if (busy || id !== active || content[id].getAttribute('aria-busy') === 'true') return;
    const mine = generation;
    const isCurrent = () => active === id && generation === mine;
    busy = true;
    const controls = [...views[id].querySelectorAll('button, input, select, textarea')].filter(c => !c.disabled);
    controls.forEach(c => { c.disabled = true; });
    status[id].textContent = '저장 중…';
    try {
      const result = await task(isCurrent);
      if (!isCurrent()) return;
      status[id].textContent = typeof done === 'function' ? done(result) : done;
      await load(id, true);
    } catch (error) {
      if (isCurrent()) status[id].textContent = [READ_FAILED,EARLIER_SAVED].includes(error.message)
        ? error.message : saveResultUnknown(error) ? unknown : FAILURE;
    } finally {
      busy = false;
      controls.forEach(c => { if (c.isConnected) c.disabled = false; });
    }
  }

  function saveOffice(name, args, done, matches) {
    const key = `${name}:${args.office_id ?? args.payload.registration_no}:${args.new_status ?? ''}`;
    return act('pf-offices', () => persist(key,args,() => call(name,args),async () =>
      (await readList('admin_list_offices')).some(matches)),done);
  }

  function officeForm(offices) {
    const form = el('form', '', { class: 'admin-form', 'aria-label': '회원 사무소 등록' });
    const phone = field('등록관청 신고 전화', input('registered_phone', { required: '', type: 'tel', placeholder: '02-000-0000', 'aria-describedby':'registered-office-phone-help' }));
    phone.append(el('small',PHONE_HELP,{id:'registered-office-phone-help'}));
    const representative = field('대표자(개업공인중개사)', input('representative', {required:'',maxlength:'30','aria-describedby':'office-representative-help'}));
    representative.append(el('small','대표자는 공공 기록에 나온 이름을 적으세요.',{id:'office-representative-help'}));
    form.append(el('h2', '사무소 등록', { class: 'pf-form-group' }),
      field('중개사무소 등록번호', input('registration_no', { required: '', maxlength: '40', autocomplete: 'off' })),
      field('사무소명(등록증과 같게)', input('office_name', { required: '', maxlength: '80' })),
      field('소재지', input('address', { required: '', maxlength: '160' })),
      representative,
      phone,
      check('documents_checked', '공공 기록(다르면 등록증)으로 사무소를 확인했습니다'),
      check('representative_checked', '공공 기록에 나온 번호로 전화해 대표에게 확인했습니다'),
      el('button', '사무소 등록', { type: 'submit' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      let payload;
      try { payload = officePayload(values(form)); } catch (error) { status['pf-offices'].textContent = error.message; return; }
      const fields = ['registration_no','office_name','address','representative','registered_phone'];
      const existing = offices.some(row => row.registration_no === payload.registration_no);
      saveOffice('admin_create_office', {payload}, '사무소를 등록했습니다. 등록 상태를 기록하고 활동으로 바꾸면 매물을 올릴 수 있습니다.',
        row => !existing && fields.every(field => row[field] === payload[field]));
    });
    return form;
  }

  async function readJoin(id, offset) {
    // Changing status can move the application to another page. Read the unfiltered list.
    const page = p_offset => readList('pf_admin_list_office_joins',{p_offset});
    if (offset) {
      const row = (await page(offset)).find(row => row.id === id);
      if (row) return row;
    }
    for (let from = 0;; from += JOIN_PAGE_SIZE) {
      const rows = await page(from);
      const row = rows.find(row => row.id === id);
      if (row || rows.length < JOIN_PAGE_SIZE) return row;
    }
  }

  function joinList(result, form) {
    const board = el('section','',{class:'office-join-admin','aria-labelledby':'office-join-heading'});
    board.append(el('h3',finishedOnly ? '연락처를 지울 이용 신청' : '이용 신청 목록',{id:'office-join-heading',tabindex:'-1'}));
    if (finishedOnly) board.append(el('a','전체 신청 보기',{href:'#office-joins',class:'admin-btn admin-btn--ghost'}));
    if (!Array.isArray(result)) {
      const retry = el('button','다시 시도',{type:'button'});
      retry.addEventListener('click',() => load('pf-offices'));
      board.append(el('p','신청 목록을 불러오지 못했어요.'),retry);
      return board;
    }
    if (!result.length) board.append(el('p','이 페이지에는 신청이 없어요.'));
    const offset = finishedOnly ? 0 : joinOffset;
    const save = (name,args,message,matches) => act('pf-offices',async () => {
      await persist(`${name}:${args.p_id}:${args.p_status ?? ''}`,args,async () => {
        if (await call(name,args) !== true) throw new Error(FAILURE);
      },async () => matches(await readJoin(args.p_id,offset)));
      onJoinChanged?.();
    },message);
    for (const row of result) {
      const card = el('fieldset');
      const note = input('join_note',{maxlength:'300',value:row.admin_note ?? ''});
      const open = ['new','checking'].includes(row.status);
      const args = {p_id:row.id,p_revision:row.revision};
      card.append(el('legend',row.office_name),el('p',`${JOIN_STATUS[row.status]} (${local(row.created_at)} 접수)`),
        el('p',`중개사무소 등록번호: ${row.registration_no}`),
        el('p',`신청하는 분: ${row.applicant_name} (${row.role})`),el('p',`연락받을 번호: ${row.phone}`),el('p',`전할 말: ${row.message || '없어요'}`));
      if (open) card.append(el('p','① 서울부동산정보광장에서 등록번호로 찾기 ② 사무소 이름과 영업 상태 확인하기. 대표자는 공공 기록에 나온 이름을 적으세요. ③ 신청서 번호가 아니라 그곳에 나온 번호로 전화하기'));
      if (open) card.append(field('처리 메모 (선택)',note));
      else if (row.admin_note) card.append(el('p',`처리 메모: ${row.admin_note}`));
      if (row.handled_at) card.append(el('p',`마지막 처리: ${local(row.handled_at)}`));
      const actions = el('div','',{class:'office-join-actions'});
      const button = (label,run,enabled = true) => {
        const node = el('button',label,{type:'button'});
        node.disabled = !enabled;
        node.addEventListener('click',run);
        actions.append(node);
      };
      const change = (next,message) => {
        const draft = note.value.trim() || null;
        save('pf_admin_update_office_join',{...args,p_status:next,p_note:draft},message,
          current => current?.status === next && current.revision > row.revision && current.admin_note === (draft ?? row.admin_note));
      };
      if (!finishedOnly) {
        button('확인 시작',() => change('checking','확인을 시작했어요.'),row.status === 'new');
        button('사무소 등록 칸에 채우기',() => {
          form.parentElement.open = true;
          if (['address','registered_phone','representative'].some(key => form.elements[key].value) ||
              ['documents_checked','representative_checked'].some(key => form.elements[key].checked)) {
            status['pf-offices'].textContent = '다른 사무소의 확인 내용이 섞이지 않도록 소재지, 대표자, 신고 전화, 확인 표시를 먼저 비워 주세요.';
            form.elements.address.focus();return;
          }
          fillOfficeJoin(form,row);form.elements.registration_no.focus();
        },open);
        button('거절',() => {if (window.confirm('이 신청을 거절할까요?')) change('declined','신청을 거절했어요.');},open);
        if (row.status === 'checking') button('초대 보냈어요',() => {
          if (window.confirm('기존 초대 화면에서 만든 링크를 확인한 분에게 보내셨나요?')) change('invited','초대를 보냈다고 기록했어요.');
        });
      }
      button('연락처 지우기',() => {
        if (window.confirm('연락처와 함께 이름, 전할 말 등 신청서에 적힌 내용과 처리 메모도 지워요. 되돌릴 수 없어요. 지울까요?')) {
          save('pf_admin_forget_office_join',args,'신청서 내용을 지웠습니다. 처리 기록만 남습니다.',current => !current);
        }
      },!open);
      card.append(actions);board.append(card);
    }
    const paging = el('div','',{class:'office-join-actions'});
    for (const [label,delta,show] of [['이전 신청 목록',-JOIN_PAGE_SIZE,joinOffset>0],['다음 신청 목록',JOIN_PAGE_SIZE,result.length===JOIN_PAGE_SIZE]]) {
      if (!show) continue;
      const control = el('button',label,{type:'button'});
      control.addEventListener('click',() => {joinOffset += delta;focusJoins = true;void load('pf-offices');});
      paging.append(control);
    }
    board.append(paging);
    return board;
  }

  function registryForm(office) {
    const form = el('form', '', { class: 'admin-form', 'aria-label': `${office.office_name} 등록 상태 기록` });
    const registry = choice('registry_status', REGISTRY_STATUS);
    registry.value = office.registry_status;
    form.append(field('등록 상태', registry), field('확인 경로', choice('source', REGISTRY_SOURCE)),
      field('행정처분 종류(없으면 비움)', input('sanction_type', { maxlength: '40', value: office.sanction_type ?? '' })),
      field('처분 시작일', input('sanction_from', { type: 'date', value: office.sanction_from ?? '' })),
      field('처분 종료일', input('sanction_to', { type: 'date', value: office.sanction_to ?? '' })),
      field('확인 내용(화면에 보인 값, 다른 점)', input('note', { maxlength: '300' })),
      el('button', '등록 상태 기록', { type: 'submit' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      let args;
      try { args = registryArgs(office.id, values(form)); } catch (error) { status['pf-offices'].textContent = error.message; return; }
      act('pf-offices', () => call('admin_record_office_registry', args), '등록 상태를 기록했습니다.',
        '등록 상태가 기록됐는지 확인하지 못했습니다. 다시 누르면 기록이 하나 더 남을 수 있습니다.');
    });
    return form;
  }

  function inviteForm(office) {
    const form = el('form', '', { class: 'admin-form', 'aria-label': `${office.office_name} 초대` });
    form.append(field('역할', choice('role', ROLES)),
      field('이름', input('display_name', { required: '', maxlength: '30' })),
      field('이름과 역할을 어디서 확인했나요?', choice('checked_source', ROLE_CHECK, '골라 주세요')),
      check('representative_confirmed', '사무소 대표에게도 이 사람과 역할이 맞는지 확인했습니다'),
      el('button', '초대 링크 만들기', { type: 'submit' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const { role, display_name: name, checked_source, representative_confirmed } = values(form);
      if (String(name).trim().length < 2) { status['pf-offices'].textContent = '초대할 사람의 이름을 적어 주세요.'; return; }
      if (!Object.hasOwn(ROLE_CHECK, checked_source)) { status['pf-offices'].textContent = '이름과 역할을 어디서 확인했는지 골라 주세요.'; return; }
      if (representative_confirmed !== true) { status['pf-offices'].textContent = '사무소 대표에게 확인한 뒤 표시해 주세요. 확인되지 않으면 초대하지 마세요.'; return; }
      secrets.replaceChildren();
      act('pf-offices', async isCurrent => {
        const token = await call('admin_issue_office_invite', { office_id: office.id, role, display_name: String(name).trim(), checked_source });
        if (!isCurrent()) return;
        const box = el('p');
        box.append(`${office.office_name} ${role} 초대 링크(7일, 1회용, 이 화면을 떠나면 다시 볼 수 없음): `,
          el('code', officeInviteLink(token, base)));
        secrets.replaceChildren(box);
      }, '초대 링크를 만들었습니다. 직접 전달해 주세요. 자동으로 보내지 않습니다.',
      '초대 링크를 받지 못했습니다. 다시 누르면 별도의 초대 링크가 만들어질 수 있습니다.');
    });
    return form;
  }

  function disclosure(title, body) {
    const details = el('details');
    details.append(el('summary', title), body);
    return details;
  }

  function reasonForm(title, label, submit) {
    const form = el('form','',{class:'admin-form','aria-label':title});
    form.append(field(label,input('reason',{required:'',maxlength:'300'})),el('button',title,{type:'submit'}));
    form.addEventListener('submit',event => {
      event.preventDefault();
      const reason = values(form).reason.trim();
      if (reason) submit(reason);
      else form.elements.reason.focus();
    });
    return disclosure(title,form);
  }

  function officeCard(office, today) {
    const card = el('fieldset');
    const standing = officeStanding(office, today);
    card.append(el('legend', `${office.office_name}${office.is_operator ? ' (운영 사무소)' : ''}`),
      el('p', `등록번호 ${office.registration_no} · 대표 ${office.representative} · 신고 전화 ${office.registered_phone}`),
      el('p', `소재지 ${office.address}`),
      el('p', `상태 ${OFFICE_STATUS[office.status] ?? office.status} · 등록 상태 ${office.registry_status} (${office.registry_source ? REGISTRY_SOURCE[office.registry_source] : '미확인'}, ${local(office.registry_checked_at)})`),
      el('p', standing.text, { class: standing.open ? 'pf-ok' : 'pf-hold' }));
    if (office.sanction_type) {
      card.append(el('p', `행정처분: ${office.sanction_type} ${office.sanction_from}~${office.sanction_to ?? ''} · ${office.sanction_reviewed_at ? `검토함 ${local(office.sanction_reviewed_at)}` : '검토 전'}`));
      if (!office.sanction_reviewed_at) {
        card.append(reasonForm('처분 검토 기록','처분 확인 결과 (현재 업무정지 중이면 기록할 수 없습니다)',note =>
          saveOffice('admin_review_office_sanction', {office_id:office.id,note}, '처분 검토를 기록했습니다.',
            row => row.id === office.id && Boolean(row.sanction_reviewed_at) &&
              row.sanction_type === office.sanction_type && row.sanction_from === office.sanction_from && row.sanction_to === office.sanction_to)));
      }
    }
    for (const [next, text] of [['active', '매물 올리기 허용'], ['suspended', '잠시 멈추기'], ['left', '탈퇴 처리']]) {
      if (office.status === next) continue;
      card.append(reasonForm(text,`${OFFICE_STATUS[next]} 상태로 바꾸는 이유`,reason =>
        saveOffice('admin_set_office_status',{office_id:office.id,new_status:next,reason}, '사무소 상태를 바꿨습니다.',
          row => row.id === office.id && row.status === next)));
    }
    for (const [title, form] of [['등록 상태 기록', registryForm(office)], ['사람 초대', inviteForm(office)], ['역할마다 할 수 있는 일', roleTable()]]) {
      const details = el('details');
      details.append(el('summary', title), form);
      card.append(details);
    }
    return card;
  }

  function saveListing(name, args, action, done) {
    const events = filter => readList('admin_list_member_listing_events',{listing_id:args.listing_id},filter);
    const sameVisit = actual => ['visited_on','visitor','scope'].every(key => actual?.[key] === args.visit[key]);
    return act('pf-member-queue',() => persist(`${name}:${args.listing_id}:${action}`,args,() => call(name,args),
      async before => (await events(query => query.gt('id',before))).some(event =>
        event.action === action && event.source === (args.source ?? 'admin') && event.reason === (args.reason ?? null) &&
        (!args.visit || sameVisit(event.snapshot?.listing?.operator_visit)) &&
        (!args.notice_received_at ||
          Date.parse(event.snapshot?.listing?.notice_received_at) === Date.parse(args.notice_received_at))),
      async () => (await events(query => query.order('id',{ascending:false}).limit(1)))[0]?.id ?? 0),done);
  }

  function queueCard(row) {
    const card = el('fieldset');
    const line = queueLine(row);
    card.append(el('legend', row.title), el('p', row.office_name), el('p', line.text, { class: line.urgent ? 'pf-hold' : '' }));
    if (['active','paused'].includes(row.status)) {
      const visit = el('form','',{class:'admin-form','aria-label':`${row.title} 롯데부동산 현장방문`});
      visit.append(field('롯데부동산 방문일',input('visited_on',{type:'date',required:'',max:seoulToday()})),
        field('확인자',input('visitor',{required:'',maxlength:'30'})),field('확인 범위(손님에게 공개, 이름·호수 제외)',input('scope',{required:'',maxlength:'300'})),
        el('button','롯데부동산 현장방문 기록',{type:'submit'}));
      visit.addEventListener('submit',event => {
        event.preventDefault();
        let args;
        try { args = operatorVisitArgs(row.listing_id,values(visit),seoulToday()); }
        catch (error) { status['pf-member-queue'].textContent = error.message; return; }
        saveListing('admin_record_operator_visit',args,'visit','롯데부동산 현장방문을 기록했습니다.');
      });
      card.append(disclosure('방문 기록',visit));
    }
    if (line.canResume) {
      card.append(reasonForm('다시 게시','다시 게시할 수 있는 근거',reason =>
        saveListing('admin_resume_member_listing',{listing_id:row.listing_id,reason},'resume','다시 게시했습니다. 신고는 「유지」로 정리했습니다.')));
    }
    if (row.status === 'active') {
      const form = el('form', '', { class: 'admin-form', 'aria-label': `${row.title} 임시 중단` });
      form.append(field('중단 사유', choice('source', PAUSE_SOURCE)), field('내용', input('reason', { required: '', maxlength: '300' })),
        field('계약 체결 통보 시각(게시 사무소가 먼저 받았으면 그 시각)', input('notice', { type: 'datetime-local' })), el('button', '임시 중단', { type: 'submit' }),
        el('p', '관청의 일반 자료 요청만으로는 중단하지 않습니다. 특정 광고의 위반 의심이나 계약 체결 통보일 때 중단합니다.'));
      form.addEventListener('submit', event => {
        event.preventDefault();
        const v = values(form);
        if (!v.reason.trim()) { status['pf-member-queue'].textContent = '중단 내용을 적어 주세요.'; return; }
        saveListing('admin_pause_member_listing', { listing_id: row.listing_id, source: v.source, reason: v.reason.trim(),
          notice_received_at: v.notice ? new Date(`${v.notice}:00+09:00`).toISOString() : null },'pause','임시 중단했습니다.');
      });
      card.append(disclosure('임시 중단',form));
    }
    for (const [next, text, source] of [['unlisted', '내리기', 'admin'], ['completed', '거래완료로 내리기', 'deal_completed']]) {
      card.append(reasonForm(text,'확인한 내용',reason =>
        saveListing('admin_close_member_listing',{listing_id:row.listing_id,new_status:next,source,reason},
          next === 'completed' ? 'complete' : 'unlist','광고를 내렸습니다. 기록은 남습니다.')));
    }
    return card;
  }

  async function load(id, keepMessage = false) {
    if (id !== active) return;
    const mine = ++generation;
    const target = content[id];
    retry[id].hidden = true;
    target.replaceChildren();
    target.setAttribute('aria-busy', 'true');
    if (!keepMessage) status[id].textContent = '불러오는 중…';
    try {
      if (id === 'pf-offices') {
        const [offices,joins] = await Promise.all([
          call('admin_list_offices'),
          call('pf_admin_list_office_joins',{p_offset:joinOffset,...(finishedOnly ? {p_finished_only:true} : {})}).catch(error => MISSING.includes(error.code) ? null : false),
        ]);
        if (mine !== generation) return;
        const form = officeForm(offices);
        if (joins !== null) target.append(joinList(joins,form));
        const review = el('section');
        const list = el('ul');
        const instant = Date.now();
        for (const office of offices) {
          const reasons = registryReviewReasons(office,instant);
          if (reasons.length) list.append(el('li',`${office.office_name} · ${office.registration_no}: ${reasons.join(' · ')}`));
        }
        review.append(el('h3','다시 확인할 사무소'),list.childElementCount ? list : el('p','다시 확인할 사무소가 없습니다.'));
        target.append(review,el('h3','등록한 사무소'));
        if (!offices.length) target.append(el('p','아직 등록한 회원 사무소가 없습니다.'));
        const today = seoulToday();
        for (const office of offices) target.append(officeCard(office, today));
        target.append(disclosure('사무소 등록',form));
        if (focusJoins) {target.querySelector('#office-join-heading')?.focus();focusJoins = false;}
      } else {
        const rows = await call('admin_member_listing_queue');
        if (mine !== generation) return;
        if (!rows.length) target.append(el('p', '처리할 매물이 없습니다. 신고나 계약 통보가 들어오면 여기에 먼저 보입니다.'));
        for (const row of orderQueue(rows)) target.append(queueCard(row));
      }
      if (!keepMessage) status[id].textContent = '';
    } catch (error) {
      if (mine !== generation) return;
      status[id].textContent = MISSING.includes(error.code)
        ? (id === 'pf-offices' ? '아직 열지 않은 기능입니다. 열리면 여기서 회원 사무소를 등록하고 확인합니다.' : '아직 열지 않은 기능입니다. 열리면 여기서 광고 신고와 계약 통보를 처리합니다.')
        : '목록을 불러오지 못했습니다.';
      retry[id].hidden = false;
    } finally {
      if (mine === generation) target.removeAttribute('aria-busy');
    }
  }

  return {
    activate(id,{showJoins = false,showFinished = false} = {}) {
      if (active === 'pf-offices' && id !== active) {
        secrets.replaceChildren();content['pf-offices'].replaceChildren();joinOffset = 0;focusJoins = false;
      }
      const changed = active !== id || showFinished !== finishedOnly || showJoins !== joinsOnlyRoute;
      if (busy && !changed) return;
      if (showJoins) {joinOffset = 0;focusJoins = true;}
      if (showFinished !== finishedOnly) joinOffset = 0;
      finishedOnly = showFinished;
      joinsOnlyRoute = showJoins;
      if (changed) generation++;
      active = id;
      if (views[id]) return load(id);
    }
  };
}
