// Phase 2 admin tabs: 회원 사무소 (offices, registry, invites) and 중단 대기 (paused ads, reports, deal notices).
// Every call goes through the P2-M1 RPCs; until those exist the tabs say the DB is pending.

const MISSING = ['PGRST202', '42883', '42P01'];
const FAILURE = '저장하지 못했습니다. 빨간 칸을 확인하세요. 그래도 안 되면 다시 로그인하세요.';
const PHONE = /^0[0-9]{1,2}-[0-9]{3,4}-[0-9]{4}$/;
const DATE = /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validDate = value => DATE.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;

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
export const ROLES = ['대표', '소속공인중개사', '중개보조원'];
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
    throw new Error('등록증·사업자등록증과 대표자 확인을 마친 뒤 등록할 수 있습니다.');
  }
  return payload;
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

export function mountMemberOffices({ client, requireAdmin, root = document, base = location.href }) {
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
  let active = '', generation = 0, busy = false;
  window.addEventListener('pagehide', () => { generation++; secrets.replaceChildren(); });

  async function call(name, args) {
    await requireAdmin();
    const { data, error } = await client.rpc(name, args);
    if (error) { const failure = new Error(FAILURE); failure.code = error.code; throw failure; }
    return data;
  }

  async function act(id, task, done) {
    if (busy) return;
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
      if (isCurrent()) status[id].textContent = '저장 결과를 확인하지 못했습니다. 기록을 확인한 뒤 다시 진행해 주세요.';
    } finally {
      busy = false;
      controls.forEach(c => { if (c.isConnected) c.disabled = false; });
      if (!isCurrent() && views[active]) void load(active);
    }
  }

  function officeForm() {
    const form = el('form', '', { class: 'admin-form', 'aria-label': '회원 사무소 등록' });
    form.append(el('h2', '사무소 등록', { class: 'pf-form-group' }),
      field('중개사무소 등록번호', input('registration_no', { required: '', maxlength: '40', autocomplete: 'off' })),
      field('사무소명(등록증과 같게)', input('office_name', { required: '', maxlength: '80' })),
      field('소재지', input('address', { required: '', maxlength: '160' })),
      field('대표자(개업공인중개사)', input('representative', { required: '', maxlength: '30' })),
      field('등록관청 신고 전화', input('registered_phone', { required: '', type: 'tel', placeholder: '02-000-0000' })),
      check('documents_checked', '등록증·사업자등록증을 확인했습니다(파일은 보관하지 않음)'),
      check('representative_checked', '대표자·등록 사항을 서울부동산정보광장에서 대조했습니다'),
      el('button', '사무소 등록', { type: 'submit' }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      let payload;
      try { payload = officePayload(values(form)); } catch (error) { status['pf-offices'].textContent = error.message; return; }
      act('pf-offices', () => call('admin_create_office', { payload }), '사무소를 등록했습니다. 등록 상태를 기록하고 활동으로 바꾸면 매물을 올릴 수 있습니다.');
    });
    return form;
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
      act('pf-offices', () => call('admin_record_office_registry', args), '등록 상태를 기록했습니다.');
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
      }, '초대 링크를 만들었습니다. 직접 전달해 주세요. 자동으로 보내지 않습니다.');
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
          act('pf-offices', () => call('admin_review_office_sanction', {office_id:office.id,note}), '처분 검토를 기록했습니다.')));
      }
    }
    for (const [next, text] of [['active', '매물 올리기 허용'], ['suspended', '잠시 멈추기'], ['left', '탈퇴 처리']]) {
      if (office.status === next) continue;
      card.append(reasonForm(text,`${OFFICE_STATUS[next]} 상태로 바꾸는 이유`,reason =>
        act('pf-offices', () => call('admin_set_office_status',{office_id:office.id,new_status:next,reason}), '사무소 상태를 바꿨습니다.')));
    }
    for (const [title, form] of [['등록 상태 기록', registryForm(office)], ['사람 초대', inviteForm(office)]]) {
      const details = el('details');
      details.append(el('summary', title), form);
      card.append(details);
    }
    return card;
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
        act('pf-member-queue',() => call('admin_record_operator_visit',args),'롯데부동산 현장방문을 기록했습니다.');
      });
      card.append(disclosure('방문 기록',visit));
    }
    if (line.canResume) {
      card.append(reasonForm('다시 게시','다시 게시할 수 있는 근거',reason =>
        act('pf-member-queue', () => call('admin_resume_member_listing',{listing_id:row.listing_id,reason}), '다시 게시했습니다. 신고는 「유지」로 정리했습니다.')));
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
        act('pf-member-queue', () => call('admin_pause_member_listing', { listing_id: row.listing_id, source: v.source, reason: v.reason.trim(),
          notice_received_at: v.notice ? new Date(`${v.notice}:00+09:00`).toISOString() : null }), '임시 중단했습니다.');
      });
      card.append(disclosure('임시 중단',form));
    }
    for (const [next, text, source] of [['unlisted', '내리기', 'admin'], ['completed', '거래완료로 내리기', 'deal_completed']]) {
      card.append(reasonForm(text,'확인한 내용',reason =>
        act('pf-member-queue', () => call('admin_close_member_listing',{listing_id:row.listing_id,new_status:next,source,reason}), '광고를 내렸습니다. 기록은 남습니다.')));
    }
    return card;
  }

  async function load(id, keepMessage = false) {
    if (id !== active || (busy && !keepMessage)) return;
    const mine = ++generation;
    const target = content[id];
    retry[id].hidden = true;
    target.replaceChildren();
    target.setAttribute('aria-busy', 'true');
    if (!keepMessage) status[id].textContent = '불러오는 중…';
    try {
      if (id === 'pf-offices') {
        const offices = await call('admin_list_offices');
        if (mine !== generation) return;
        const review = el('section');
        const list = el('ul');
        const instant = Date.now();
        for (const office of offices) {
          const reasons = registryReviewReasons(office,instant);
          if (reasons.length) list.append(el('li',`${office.office_name} · ${office.registration_no}: ${reasons.join(' · ')}`));
        }
        review.append(el('h3','등록 대조 — 사람 확인'),list.childElementCount ? list : el('p','사람 확인이 필요한 사무소가 없습니다.'));
        target.append(review,el('h3','등록한 사무소'));
        if (!offices.length) target.append(el('p','아직 등록한 회원 사무소가 없습니다.'));
        const today = seoulToday();
        for (const office of offices) target.append(officeCard(office, today));
        target.append(disclosure('사무소 등록',officeForm()));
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
    activate(id) {
      if (active === 'pf-offices' && id !== active) secrets.replaceChildren();
      if (active !== id) generation++;
      active = id;
      if (views[id]) return load(id);
    }
  };
}
