import {boardText, mountAdminBoard} from './adminBoard.mjs';

const statuses = {waiting:'확인 전',posted:'올림',skipped:'안 올림'};
const fields = {
  address:'동과 지번',use:'용도',transaction_type:'거래',price:'매매가',deposit:'보증금',rent:'월세',
  area:'전용면적',land_area:'대지면적',approved_on:'사용승인일',move_in:'입주 가능일',floor:'해당 층',
  total_floors:'총층수',rooms:'방 수',baths:'욕실 수',parking:'주차대수',households:'세대수',
  elevator:'엘리베이터',direction:'방향',direction_basis:'방향 기준',fee:'관리비',options:'옵션',
  title:'매물 이름',description:'손님에게 보일 설명',source_registered_on:'직방에 올린 날',
};
const formFields = {
  address:'address',use:'use',transaction_type:'transactionType',price:'price',deposit:'deposit',rent:'monthlyRent',
  area:'area',approved_on:'approved_on',move_in:'move_in_mode',floor:'floor',total_floors:'total_floors',
  rooms:'rooms',baths:'baths',parking:'parking',direction:'direction',direction_basis:'direction_basis',
  fee:'fee',title:'title',description:'description',
};
const maxBytes = 1048576;
const unitPattern = /\d+\s*호(?![가-힣])/u;
const money = (value,unit = '만원') => typeof value === 'number' ? `${value.toLocaleString('ko-KR')}${unit}` : value;
const area = value => typeof value === 'number' ? `${value}㎡` : value;
const price = ({facts:f}) => f.transaction_type === '월세'
  ? `보증금 ${boardText(money(f.deposit))} / 월세 ${boardText(money(f.rent))}`
  : money(f.transaction_type === '전세' ? f.deposit : f.price);
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0,10) === value;

export function importedListingPrefill({facts, checks, unit_note}) {
  const values = {}, notes = [];
  const tx = facts.transaction_type;
  const blocked = new Set(checks.map(({field}) => field));
  const control = field => field === 'deposit' && tx === '전세' ? 'price' : Object.hasOwn(formFields,field) ? formFields[field] : '';
  const note = (field,reason) => notes.push({name:control(field), label:fields[field],reason});
  const unit = String(unit_note ?? '').normalize('NFKC').trim();
  for (const [field,raw] of Object.entries(facts)) {
    const name = control(field);
    if (!name || blocked.has(field) || raw == null || raw === '') continue;
    let value = raw;
    if (['address','title','description'].includes(field)) {
      const text = String(raw).normalize('NFKC');
      const bareUnit = unit.replace(/\s*호$/u,'');
      const containsUnit = unit && (/^\d{2,}$/.test(bareUnit)
        ? new RegExp(`(?<![\\d-])${bareUnit}(?![\\d-])`).test(text)
        : text.includes(unit));
      if (unitPattern.test(text) || containsUnit) { note(field,'호수로 보이는 내용은 빼고 적어 주세요.'); continue; }
    }
    if (field === 'price' && tx !== '매매' || field === 'deposit' && !['월세','전세'].includes(tx) || field === 'rent' && tx !== '월세') continue;
    if (field === 'fee') value = typeof raw === 'number' ? raw / 10000 : null;
    if (field === 'rooms' && typeof raw === 'string') {
      value = /방\s*(\d+)/u.exec(raw)?.[1] ?? (/원룸/u.test(raw) ? 1 : raw === '투룸' ? 2 : raw === '쓰리룸' ? 3 : null);
    }
    if (['floor','total_floors'].includes(field) && typeof raw === 'string') {
      const match = /^(지하\s*)?(-?\d+)\s*층?$/u.exec(raw);
      value = match ? (match[1] ? -Math.abs(Number(match[2])) : Number(match[2])) : null;
    }
    if (field === 'parking' && typeof raw === 'string') value = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
    if (field === 'approved_on' && !date(raw)) value = null;
    if (field === 'move_in') {
      const korean = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s*이후)?$/u.exec(raw);
      const day = korean ? `${korean[1]}-${korean[2].padStart(2,'0')}-${korean[3].padStart(2,'0')}` : raw;
      if (date(day)) { values.move_in_mode = 'date'; values.move_in_date = day; continue; }
      value = raw === '즉시' || raw === '즉시 입주' ? '즉시' : null;
    }
    if (field === 'transaction_type' && !['매매','전세','월세'].includes(raw)) value = null;
    if (value == null) note(field,'가져온 값을 이 칸에 바로 넣을 수 없어요. 확인하고 적어 주세요.');
    else values[name] = value;
  }
  for (const {field,reason} of checks) if (Object.hasOwn(fields,field)) note(field,reason);
  // The sale price and the jeonse deposit share one control. A flagged value wins over any other input for that control.
  for (const {name} of notes) if (name) delete values[name];
  return {values,notes};
}

export function showImportedReviewNotes(form,notes = []) {
  for (const control of form.querySelectorAll('[data-import-review-control]')) {
    const ids = (control.getAttribute('aria-describedby') || '').split(' ').filter(id => id && !id.startsWith('import-review-'));
    if (ids.length) control.setAttribute('aria-describedby',ids.join(' '));
    else control.removeAttribute('aria-describedby');
    delete control.dataset.importReviewControl;
  }
  form.querySelectorAll('[data-import-review-note]').forEach(node => node.remove());
  const summary = form.querySelector('[data-import-review-summary]');
  const list = summary.querySelector('ul');
  list.replaceChildren();
  summary.hidden = !notes.length;
  notes.forEach(({name,label,reason},index) => {
    const text = `중개사 재확인: ${reason}`;
    const item = document.createElement('li');
    item.textContent = `${label}: ${text}`;
    list.append(item);
    const control = name && form.elements.namedItem(name);
    const container = control?.closest('.admin-field');
    if (!container) return;
    const marker = document.createElement('small');
    marker.id = `import-review-${index}`;
    marker.dataset.importReviewNote = '';
    marker.textContent = text;
    container.append(marker);
    control.dataset.importReviewControl = '';
    control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),marker.id].filter(Boolean).join(' '));
  });
}

function detailValue(row,key) {
  const raw = row.facts[key];
  const value = ['price','deposit','rent'].includes(key) ? money(raw) : key === 'fee' ? money(raw,'원') :
    ['area','land_area'].includes(key) ? area(raw) : Array.isArray(raw) ? raw.join(', ') : typeof raw === 'boolean' ? raw ? '있음' : '없음' : raw;
  const checks = row.checks.filter(check => check.field === key);
  if (!checks.length) return value;
  const wrapper = document.createElement('div');
  wrapper.textContent = boardText(value);
  for (const {reason} of checks) {
    const marker = document.createElement('strong');
    marker.dataset.importReviewNote = '';
    marker.textContent = `중개사 재확인: ${reason}`;
    wrapper.append(marker);
  }
  return wrapper;
}

export function mountAdminImportedListings(root,api,{onOpen,onChanged}) {
  const list = (p_status,p_limit,p_offset) => api.rpc('admin_list_imported_listings',{p_status,p_limit,p_offset});
  const setStatus = (p_id,p_status,p_listing_id = null) => api.rpc('admin_set_imported_listing',{p_id,p_status,p_listing_id});
  const trade = row => row.facts.transaction_type;
  const address = row => row.facts.address;
  const board = mountAdminBoard(root.querySelector('[data-imported-board]'),{
    title:'가져온 매물',route:'imported-listings',statuses,newStatus:'waiting',
    columns:[['trade','거래',trade],['title','동과 지번',address],['price','가격',price],
      ['area','면적',row => area(row.facts.area)],['review','재확인',row => `재확인 ${row.checks.length}개`],['status','상태']],
    loadPage:async offset => (await list(null,50,offset)).rows,
    async loadOne(id) {
      for (let offset = 0;; offset += 50) {
        const {rows,total} = await list(null,50,offset);
        const row = rows.find(entry => entry.id === id);
        if (row || offset + rows.length >= total || !rows.length) return row ?? null;
      }
    },
    trade,phone:() => '',searchLabel:'동과 지번, 매물 이름',searchFields:[address,row => row.facts.title],
    detailTitle:address,
    detailFields:row => [['상태',statuses[row.status]],...Object.entries(fields).map(([key,label]) => [label,detailValue(row,key)]),
      ['호수(손님에게 안 보임, 직방 표기라 실제와 다를 수 있음)',row.unit_note]],
    renderActions(row,bar,{refresh,message,button}) {
      if (row.status === 'waiting') bar.append(button('이 내용으로 매물 올리기',() => onOpen(row),true));
      if (row.status === 'posted') return;
      const next = row.status === 'waiting' ? 'skipped' : 'waiting';
      bar.append(button(next === 'skipped' ? '안 올리기' : '다시 확인 전으로',async () => {
        const controls = [...bar.querySelectorAll('button')];
        controls.forEach(item => { item.disabled = true; });
        try {
          await setStatus(row.id,next);
          onChanged();
          await refresh();
        } catch { message('상태를 바꾸지 못했습니다. 다시 시도해 주세요.',true); }
        finally { controls.forEach(item => { item.disabled = false; }); }
      }));
    },
  });
  const form = root.querySelector('[data-imported-file-form]');
  const file = form.querySelector('input');
  const submit = form.querySelector('button');
  const message = form.querySelector('[role="status"]');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const selected = file.files[0];
    if (!selected || selected.size > maxBytes) { message.textContent = '1MB 이하의 JSON 파일을 골라 주세요.'; return; }
    file.disabled = submit.disabled = true;
    message.textContent = '파일을 읽는 중입니다.';
    try {
      const rows = JSON.parse(await selected.text());
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error();
      const {inserted,updated,skipped} = await api.rpc('admin_import_listings',{p_rows:rows});
      if (![inserted,updated,skipped].every(n => Number.isSafeInteger(n) && n >= 0) || inserted + updated + skipped !== rows.length) throw new Error();
      message.textContent = `새로 담음 ${inserted}건, 바뀜 ${updated}건, 건너뜀 ${skipped}건`;
      form.reset();
      onChanged();
      await board.refresh('',false);
    } catch { message.textContent = '파일을 담지 못했습니다. 최대 100건인지, 이름이나 전화번호를 넣지 않았는지 확인해 주세요.'; }
    finally { file.disabled = submit.disabled = false; }
  });
  return {...board,
    countWaiting:async () => (await list('waiting',0,0)).total,
    async markPosted(id,listingId) {
      await setStatus(id,'posted',listingId);
      onChanged();
      // Reload when the editor closes, so the review controls and focus stay put during save.
    },
  };
}
