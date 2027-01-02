import {boardDetailTable,boardText,mountAdminBoard,saveResultUnknown} from './adminBoard.mjs';
import {AD_UNCONFIRMED_DESCRIPTION,AD_UNCONFIRMED_LABEL,importedAdDateRange,importedAdFacts,importedRegisterQuery,importedRegisterResult} from './adminImportedAd.mjs';
import {fieldEvidenceBadge,separateVerifiedTotalFloors} from '../jamsilsari/js/officialListingEvidence.mjs';
import {el} from '../jamsilsari/js/shared.mjs';

const statuses = {waiting:'확인 전',posted:'올림',ended:'거래 끝남',later:'나중에 보기'};
export const importedAlreadyPosted = error => error?.code === 'LR067';
export const importedAlreadyPostedMessage = '다른 직원이 이미 올렸어요.';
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
  fee:'fee',title:'title',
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

function importedListingTitle(values) {
  const address = String(values.address ?? '').normalize('NFKC').trim();
  const place = address.match(/(?:^|\s)([가-힣]+(?:\d{1,2})?동)(?=\s+(?:산\s*)?\d)/u)?.[1];
  const kind = /^(?:아파트|오피스텔|빌라|다세대주택|연립주택|다가구주택|단독주택)$/u.test(values.use) ? values.use : '';
  const rooms = Number(values.rooms);
  if (!place || !values.transactionType || (!kind && !(rooms > 0))) return '';
  return [place,kind,rooms > 0 ? `방 ${rooms}개` : '',values.transactionType].filter(Boolean).join(' ');
}

export function importedListingPrefill({facts, checks, unit_note}) {
  const values = {}, notes = [];
  const tx = facts.transaction_type;
  const blocked = new Set(checks.map(({field}) => field));
  const control = field => field === 'deposit' && tx === '전세' ? 'price' : Object.hasOwn(formFields,field) ? formFields[field] : '';
  const note = (field,reason) => notes.push({name:control(field), label:fields[field],reason});
  const unit = String(unit_note ?? '').normalize('NFKC').trim();
  for (const [field,raw] of Object.entries(facts)) {
    const name = control(field);
    if (!name || field === 'title' || blocked.has(field) || raw == null || raw === '') continue;
    let value = raw;
    if (field === 'address') {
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
    if (field === 'rooms' && (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)))) value = null;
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
  const factualTitle = importedListingTitle(values);
  if (factualTitle) values.title = factualTitle;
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
    const text = `${AD_UNCONFIRMED_LABEL}: ${reason}`;
    const item = document.createElement('li');
    item.textContent = `${label}: ${text}`;
    list.append(item);
    // Some notes (세대수, 설명) have no box in the form; they stay in the summary only.
    const control = name ? form.elements.namedItem(name) : null;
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
    marker.textContent = `${AD_UNCONFIRMED_LABEL}: ${reason}`;
    wrapper.append(marker);
  }
  return wrapper;
}

function textNode(value,className = '') {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = boardText(value);
  return node;
}

function keyDetails(row) {
  return [
    ['동과 지번',textNode(row.facts.address,'imported-key-value')],
    ['직원 확인 호수',textNode(row.unit_note,'imported-key-value')],
    ['거래 가격',textNode(price(row),'imported-key-value')],
    ['전용면적',textNode(area(row.facts.area),'imported-key-value')],
    ['해당 층',textNode(row.facts.floor,'imported-key-value')],
  ];
}

function foldedDetails(summaryText,content,open = false) {
  const details = document.createElement('details');
  details.open = open;
  details.className = 'imported-fold';
  const summary = document.createElement('summary');
  summary.textContent = summaryText;
  details.append(summary,content);
  return details;
}

function renderReviewGroups(row,extra) {
  const differences = document.createElement('ul');
  differences.className = 'imported-differences';
  if (!row.checks.length) {
    const item = document.createElement('li');
    item.textContent = '따로 확인할 내용이 없습니다.';
    differences.append(item);
  } else for (const {field,reason} of row.checks) {
    const item = document.createElement('li');
    const source = document.createElement('span');
    const raw = row.facts[field];
    const sourceValue = ['price','deposit','rent'].includes(field) ? money(raw) : field === 'fee' ? money(raw,'원') :
      ['area','land_area'].includes(field) ? area(raw) : Array.isArray(raw) ? raw.join(', ') : raw;
    source.textContent = `${fields[field] || field}에 넣은 값: ${boardText(sourceValue)}`;
    const difference = document.createElement('strong');
    difference.textContent = `확인할 점: ${reason}`;
    item.append(source,difference);
    differences.append(item);
  }
  const core = new Set(['address','transaction_type','price','deposit','rent','area','floor']);
  const reference = boardDetailTable(Object.entries(fields).filter(([key]) => !core.has(key))
    .map(([key,label]) => [label,detailValue(row,key)]),'참고 내용');
  extra.append(foldedDetails(`꼭 확인 ${row.checks.length}개`,differences,row.checks.length > 0),foldedDetails('참고',reference));
}

export function mountAdminImportedListings(root,api,{onOpen,onChanged,onOpenPosted,lookup}) {
  const list = (p_status,p_limit,p_offset) => api.rpc('admin_list_imported_listings',{p_status,p_limit,p_offset});
  const setStatus = (p_id,p_status,p_listing_id = null) => api.rpc('admin_set_imported_listing',{p_id,p_status,p_listing_id});
  const pending = new Map();
  const unknown = '저장됐는지 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.';
  const absent = '목록에 저장한 내용이 없습니다. 다시 눌러 주세요.';
  const view = element => {
    const hash = location.hash;
    return () => hash === location.hash && element.getClientRects().length > 0;
  };
  async function readUntil(find) {
    for (let offset = 0;; offset += 50) {
      const {rows,total} = await list(null,50,offset);
      if (!Array.isArray(rows) || !Number.isSafeInteger(total)) throw new Error(unknown);
      const found = find(rows);
      if (found || offset + rows.length >= total || !rows.length) return found ?? null;
    }
  }
  const loadOne = id => readUntil(rows => rows.find(row => row.id === id));
  async function save(key,value,write,check) {
    const confirm = async test => {
      try { return await test(); }
      catch { throw new Error(unknown); }
    };
    const previous = pending.get(key);
    if (previous) {
      const found = await confirm(previous.check);
      pending.delete(key);
      if (found && previous.value === value) return null;
    }
    try { return await write(); }
    catch (error) {
      if (!saveResultUnknown(error)) throw error;
      pending.set(key,{value,check});
      if (!await confirm(check)) {
        pending.delete(key);
        throw new Error(absent);
      }
      pending.delete(key);
      return null;
    }
  }
  const errorText = (error,fallback) => [unknown,absent].includes(error?.message) ? error.message : fallback;
  const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key,ordered(value[key])])) : value;
  const same = (left,right) => JSON.stringify(ordered(left)) === JSON.stringify(ordered(right));
  function fileMatches(rows) {
    const key = row => JSON.stringify([row.source,row.source_ref]);
    const wanted = new Map(rows.map(row => [key(row),row]));
    return readUntil(page => {
      for (const row of page) {
        const sent = wanted.get(key(row));
        if (sent && (row.status !== 'waiting' || (same(row.facts,sent.facts) &&
          (row.unit_note ?? null) === (sent.unit_note ?? null) && same(row.checks,sent.checks ?? [])))) wanted.delete(key(row));
      }
      return wanted.size === 0 ? true : undefined;
    });
  }
  const trade = row => row.facts.transaction_type;
  const address = row => row.facts.address;
  const dialog = document.createElement('dialog');
  dialog.className = 'imported-ad-preview';
  dialog.setAttribute('aria-label','손님 화면 미리 보기');
  root.append(dialog);
  function preview(row, opener) {
    const isCurrent = view(opener);
    let query = lookup && importedRegisterQuery(row);
    let register, parkingBasis, buildingDong, busy = false, comparing = Boolean(query);
    const sourceEndsOn = row.facts.source_expires_on;
    let endsOn = sourceEndsOn ?? '';
    const render = () => {
      const prepared = importedAdFacts(row,register,parkingBasis,buildingDong);
      const heading = document.createElement('h2');
      heading.textContent = '손님 화면 미리 보기';
      heading.tabIndex = -1;
      const body = document.createElement('p');
      body.textContent = AD_UNCONFIRMED_DESCRIPTION;
      const notice = document.createElement('p');
      notice.setAttribute('role','status');
      const bar = document.createElement('div');
      bar.className = 'board-bar';
      const make = (label,fn) => {
        const control = document.createElement('button');
        control.type = 'button'; control.className = 'board-control';
        control.textContent = label; control.onclick = fn;
        return control;
      };
      dialog.replaceChildren(heading,textNode(AD_UNCONFIRMED_LABEL,'imported-ad-stage'),body);
      if (prepared.facts) {
        const title = document.createElement('h3');
        title.textContent = prepared.title;
        const display = prepared.payload;
        const status = {tier:'ad_unconfirmed'};
        const day = new Date().toISOString().slice(0,10);
        const provenance = Object.fromEntries((row.checks ?? []).map(({field}) =>
          [field,{source:'외부 광고',observed_on:day}]).filter(([field]) => prepared.provenance[field] === 'review'));
        const rows = separateVerifiedTotalFloors(prepared.facts,null,display,status,provenance).map(([label,value]) => {
          const badge = fieldEvidenceBadge(label,null,display,status,el,provenance);
          if (!badge) return [label,value];
          const content = textNode(value);
          content.append(badge);
          return [label,content];
        });
        dialog.append(title,boardDetailTable(rows,'공개 표시 항목'));
      } else notice.textContent = `공개하려면 더 필요한 항목: ${prepared.missing.join(', ')}`;
      if (comparing) notice.textContent = '건축물대장과 비교하고 있습니다.';
      else if (query && !register?.building) notice.textContent += ' 건축물대장으로 정하지 못한 항목은 광고 값을 보여드려요.';
      if (!comparing && (prepared.missing.includes('건물 동') || buildingDong)) {
        const label = document.createElement('label');
        label.textContent = '건물 동 (직원용) ';
        const input = document.createElement('input');
        input.value = buildingDong ?? '';
        input.maxLength = 19;
        label.append(input,make('건물 동 적용',() => {
          buildingDong = input.value;
          query = lookup && importedRegisterQuery(row,buildingDong);
          register = undefined;
          comparing = Boolean(query);
          render();
          compareRegister();
        }));
        dialog.append(label);
      }
      if (!comparing && prepared.missing.includes('주차 기준') && prepared.payload.parking != null) {
        const label = document.createElement('label');
        label.textContent = '광고의 주차 기준 ';
        const select = document.createElement('select');
        for (const [v,t] of [['','선택'],['세대당','세대당'],['건축물대장상 총','건축물대장상 총']]) select.add(new Option(t,v));
        select.onchange = () => { parkingBasis = select.value || undefined; render(); };
        label.append(select);
        dialog.append(label);
      }
      const label = document.createElement('label');
      label.textContent = '광고 끝나는 날 ';
      const endDate = document.createElement('input');
      endDate.type = 'date';
      endDate.required = true;
      const range = importedAdDateRange(row);
      endDate.min = range.min;
      if (sourceEndsOn == null) endDate.max = range.max;
      endDate.value = endsOn;
      endDate.readOnly = sourceEndsOn != null;
      endDate.oninput = () => { endsOn = endDate.value; };
      label.append(endDate);
      dialog.append(label,notice,bar);
      if (!comparing && prepared.facts && row.updated_at) bar.append(make('이 내용으로 공개하기',async () => {
        if (busy) return;
        if (!endDate.value || endDate.value<endDate.min || (!sourceEndsOn && endDate.value>endDate.max)) {
          notice.textContent = '유효한 광고 끝나는 날을 확인해 주세요. 직접 입력하는 날짜는 등록일에서 30일 이내여야 합니다.';
          endDate.focus();
          return;
        }
        busy = true;
        const controls = [...bar.querySelectorAll('button')];
        controls.forEach(item => {item.disabled = true;});
        notice.textContent = '올리는 중입니다.';
        const payload = {...prepared.payload,ad_ends_on:endDate.value};
        const finish = async text => {
          dialog.close();
          onChanged();
          if (isCurrent()) await board.refresh(text);
        };
        try {
          await save(`publish:${row.id}`,JSON.stringify(payload),
            () => api.rpc('pf_admin_publish_imported_ad',{p_id:row.id,p_facts:payload,p_expected_updated_at:row.updated_at}),
            async () => {
              const latest = await loadOne(row.id);
              return latest?.status === 'posted' && latest.ad_ends_on === payload.ad_ends_on;
            });
          await finish(`‘${AD_UNCONFIRMED_LABEL}’로 올렸습니다.`);
        } catch (err) {
          if (['LR067','LR071','23505'].includes(err?.code)) {
            await finish(importedAlreadyPostedMessage);
          } else if (['LR711','55000','P0002'].includes(err?.code)) {
            await finish('목록이 바뀌었습니다. 다시 열어 확인해 주세요.');
          } else if (isCurrent()) notice.textContent = errorText(err,'올리지 못했습니다. 표시 항목을 확인한 뒤 다시 시도해 주세요.');
          else dialog.close();
        } finally {busy = false; controls.forEach(item => {item.disabled = false;});}
      }));
      bar.append(make('닫기',() => dialog.close()));
    };
    dialog.oncancel = event => {if (busy) event.preventDefault();};
    dialog.onclose = () => {if (isCurrent()) opener.focus();};
    render();
    dialog.showModal();
    compareRegister();
    function compareRegister() {
      const pending = dialog.firstChild;
      if (!query) return;
      Promise.resolve().then(() => lookup(query)).then(importedRegisterResult,() => ({})).then(result => {
        if (!dialog.open || pending !== dialog.firstChild) return;
        register = result;
        comparing = false;
        render();
        dialog.firstChild.focus({preventScroll:true});
        dialog.scrollTop = 0;
      });
    }
  }
  function actions(row,bar,{message,button,advanceAfterAction,show}) {
    if (row.status === 'waiting') {
      bar.append(button('지금도 있어요',() => {show?.(); onOpen(row);},true));
      const {missing} = importedAdFacts(row);
      // The list only counts them; the ad's own screen names each one.
      if (missing.length) bar.append(textNode(show ? `더 필요한 항목 ${missing.length}개` : `공개하려면 더 필요한 항목: ${missing.join(', ')}`));
      if (row.updated_at && (!missing.length || (lookup && importedRegisterQuery(row)) || missing.includes('건물 동'))) {
        const open = button(missing.length ? '표시 항목 살펴보기' : '광고 중인 그대로 올리기',() => preview(row,open));
        bar.append(open);
      }
    }
    if (row.status === 'posted') {
      if (row.open_ad_stage === 'ad_unconfirmed') bar.append(textNode(AD_UNCONFIRMED_LABEL));
      if (row.open_ad_stage && row.open_ad_stage !== 'withdrawn' && onOpenPosted) {
        bar.append(button('우리 매물에서 확인하기',() => onOpenPosted(row.listing_id)));
        const end = button('거래 끝났어요',async () => {
          const isCurrent = view(bar);
          end.disabled = true;
          try {
            await save(`close:${row.listing_id}`,true,() => api.rpc('admin_set_listing_closed',{listing_id:row.listing_id,closed:true}),async () => {
              const latest = await loadOne(row.id);
              return latest?.listing_id === row.listing_id && latest.open_ad_stage === 'withdrawn';
            });
            onChanged();
            if (isCurrent()) await board.refresh('거래가 끝난 매물을 내렸습니다.');
          } catch (error) {
            if (isCurrent()) message(errorText(error,'매물을 내리지 못했습니다. 다시 시도해 주세요.'),true);
          }
          finally { end.disabled = false; }
        });
        bar.append(end);
      }
      return;
    }
    const change = async next => {
      const isCurrent = view(bar);
      const controls = [...bar.querySelectorAll('button')];
      controls.forEach(item => { item.disabled = true; });
      message('확인 결과를 저장하고 있습니다.');
      try {
        await save(`status:${row.id}`,next,() => setStatus(row.id,next),async () => (await loadOne(row.id))?.status === next);
        onChanged();
        if (!isCurrent()) return;
        if (row.status === 'waiting') await advanceAfterAction();
        else await board.refresh('다시 확인할 매물로 돌렸습니다.');
      } catch (error) {
        if (importedAlreadyPosted(error)) {
          onChanged();
          if (isCurrent()) await board.refresh(importedAlreadyPostedMessage);
        } else if (isCurrent()) message(errorText(error,'상태를 바꾸지 못했습니다. 다시 시도해 주세요.'),true);
      }
      finally { controls.forEach(item => { item.disabled = false; }); }
    };
    if (row.status === 'waiting') {
      bar.append(button('거래 끝났어요',() => change('ended')),button('나중에 볼게요',() => change('later')));
    } else bar.append(button('다시 확인할게요',() => change('waiting')));
  }
  const board = mountAdminBoard(root.querySelector('[data-imported-board]'),{
    title:'가져온 매물',route:'imported-listings',statuses,newStatus:'waiting',
    statusFilters:{...statuses,open_ad_due:AD_UNCONFIRMED_LABEL},
    statusMatches:(row,value) => value === 'open_ad_due' ? row.open_ad_due === true : row.status === value,
    columns:[['trade','거래',trade],['title','동과 지번',address],['price','가격',price],
      ['area','면적',row => area(row.facts.area)],['review','재확인',row => row.open_ad_due ? AD_UNCONFIRMED_LABEL : `재확인 ${row.checks.length}개`],['status','상태'],['reviewActions','확인 결과']],
    loadPage:async offset => (await list(null,50,offset)).rows,
    loadOne,
    trade,phone:() => '',searchLabel:'동과 지번, 매물 이름',searchFields:[address,row => row.facts.title],
    detailTitle:address,
    detailFields:row => [['상태',statuses[row.status]],...(row.open_ad_due ? [['재확인',AD_UNCONFIRMED_LABEL]] : []),...keyDetails(row)],
    actionable:row => row.status === 'waiting',
    renderExtra:renderReviewGroups,
    renderActions:actions,listActions:actions,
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
    const isCurrent = view(form);
    message.textContent = '파일을 읽는 중입니다.';
    try {
      const rows = JSON.parse(await selected.text());
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error();
      const result = await save('file',JSON.stringify(rows),() => api.rpc('admin_import_listings',{p_rows:rows}),() => fileMatches(rows));
      if (result) {
        const {inserted,updated,skipped} = result;
        if (![inserted,updated,skipped].every(n => Number.isSafeInteger(n) && n >= 0) || inserted + updated + skipped !== rows.length) throw new Error();
        message.textContent = `새로 담음 ${inserted}건, 바뀜 ${updated}건, 건너뜀 ${skipped}건`;
      } else message.textContent = '파일의 매물이 목록에 있습니다.';
      form.reset();
      onChanged();
      if (isCurrent()) await board.refresh('',false);
    } catch (error) { message.textContent = errorText(error,'파일을 담지 못했습니다. 최대 100건인지, 이름이나 전화번호를 넣지 않았는지 확인해 주세요.'); }
    finally { file.disabled = submit.disabled = false; }
  });
  return {...board,
    countWaiting:async () => (await list('waiting',0,0)).total,
    // Still to be decided: what 우리 매물 counts and finds under 올리기 전.
    async openRows() {
      const parts = await Promise.all(['waiting','later'].map(status => list(status,50,0)));
      if (!parts.every(part => Array.isArray(part?.rows))) throw new Error('Unexpected imported list');
      return parts.flatMap(({rows}) => rows);
    },
    countDue:async () => (await list('open_ad_due',0,0)).total,
    async markPosted(id,listingId) {
      await setStatus(id,'posted',listingId);
      onChanged();
      // Reload when the editor closes, so the review controls and focus stay put during save.
    },
  };
}
