import {adminDeepLink} from './adminDeepLinks.mjs';
import {adminUsesLargeText,setAdminLargeText} from './adminTextSize.mjs';

const SIZE = 50;

const trades = {'매매':'sale','전세':'lease','월세':'rent','단기':'short','기타':'other'};
const aliases = {sale:'매매',jeonse:'전세',monthly:'월세',rent:'월세',short:'단기',short_term:'단기',other:'기타','단기임대':'단기'};
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
export const boardText = value => String(value ?? '').trim() ? String(value) : '안 적음';
export function boardTrade(value) {
  const text = normalize(value);
  return Object.hasOwn(trades,text) ? text : Object.hasOwn(aliases,text) ? aliases[text] : text ? '기타' : '';
}
export function boardMatches(fields, phone, query) {
  const term = normalize(query);
  if (!term) return true;
  if (/^[+\d\s().-]+$/.test(term) && /\d/.test(term) && normalize(phone).replace(/\D/g,'').includes(term.replace(/\D/g,''))) return true;
  return fields.some(field => normalize(field).includes(term));
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(text, action, primary = false) {
  const node = el('button',text,`board-control${primary ? ' board-primary' : ''}`);
  node.type = 'button';
  node.addEventListener('click',async () => {
    if (node.disabled) return;
    const result = action();
    if (result?.then) {
      node.disabled = true;
      try { await result; } finally { node.disabled = false; }
    }
  });
  return node;
}
function select(options, value, label) {
  const field = el('select',null,'board-control');
  field.setAttribute('aria-label',label);
  for (const [key,text] of Object.entries(options)) field.add(new Option(text,key));
  field.value = value;
  return field;
}
function sizeButton() {
  const control = button('글자 크게',() => {
    setAdminLargeText(!adminUsesLargeText());
    document.querySelectorAll('[data-board-text-size]').forEach(syncSizeButton);
  });
  control.dataset.boardTextSize = '';
  syncSizeButton(control);
  return control;
}
function syncSizeButton(control) {
  control.setAttribute('aria-pressed',String(adminUsesLargeText()));
}
export function boardDetailTable(fields, label) {
  const table = el('table',null,'board-detail-table');
  table.setAttribute('aria-label',label);
  const body = table.createTBody();
  for (const [name,value] of fields) {
    const row = body.insertRow();
    const heading = el('th',name);
    heading.scope = 'row';
    const cell = el('td');
    if (value instanceof Node) cell.append(value);
    else cell.textContent = boardText(value);
    row.append(heading,cell);
  }
  return table;
}

// PostgREST uses an empty code for fetch failures; PostgreSQL class 08 means the connection failed.
export function saveResultUnknown(error) {
  return error?.code === '' || /^08[0-9A-Z]{3}$/.test(error?.code ?? '') ||
    error instanceof TypeError || ['AbortError','TimeoutError'].includes(error?.name);
}

export function mountAdminBoard(root, config) {
  if (!root) return {activate() {},refresh() {}};

  const {title,route,statuses,newStatus,newLabel=statuses[newStatus],isNew=row => row.status === newStatus,routeOf=() => route,warning=() => '',columns,loadPage,loadOne,trade,searchFields,detailTitle,detailFields,phone,renderActions,renderExtra,
    actionable,listActions,bulk,statusFilters=statuses,statusMatches=(row,value) => row.status === value,searchLabel='이름, 전화번호, 내용'} = config;
  const listHash = adminDeepLink(route);
  const scroller = root.closest('.admin-main') || document.scrollingElement;
  const list = el('div');
  const detail = el('div');
  const heading = el('h2','목록','board-list-heading');
  heading.tabIndex = -1;
  const header = el('div',null,'board-bar board-top');
  const tools = el('div',null,'board-bar');
  tools.append(button('다시 불러오기',refresh),sizeButton());
  tools.classList.add('board-quiet');
  header.append(heading,tools);
  const form = el('form',null,'board-bar board-filters');
  form.setAttribute('aria-label',`${title} 검색`);
  const status = select({'':'상태 전체',...statusFilters},'','상태');
  const deal = select({'':'거래 전체',...Object.fromEntries(Object.keys(trades).map(key => [key,key]))},'','거래');
  const search = el('input',null,'board-control board-search');
  search.type = 'search';
  search.placeholder = searchLabel;
  search.setAttribute('aria-label',search.placeholder);
  const submit = el('button','검색','board-control board-primary');
  submit.type = 'submit';
  form.append(status);
  if (trade) form.append(deal);
  form.append(search,submit);
  const notice = el('p',null,'board-notice');
  notice.setAttribute('role','status');
  const bulkBar = el('div',null,'board-bar board-bulk');
  bulkBar.setAttribute('role','group');
  bulkBar.setAttribute('aria-label','고른 글 한꺼번에 바꾸기');
  bulkBar.hidden = true;
  const results = el('div');
  const pager = el('nav',null,'board-bar board-pager');
  pager.setAttribute('aria-label','목록 쪽 번호');
  list.append(header,form,notice,bulkBar,results,pager);
  detail.hidden = true;
  root.classList.add('admin-board');
  root.replaceChildren(list,detail);

  let records = null, loading = null, dataEpoch = 0;
  let viewEpoch = 0, activeId = '', activated = false;
  let page = 1, filters = {}, returnFocus = '', listScroll = 0, returning = false;
  let previous, next, detailProgress;
  const picked = new Set();
  const idOf = row => String(row.id).toLowerCase();
  const blank = el('p',null,'board-notice');
  blank.setAttribute('role','status');

  function getRows() {
    if (records) return Promise.resolve(records);
    if (loading) return loading;
    const epoch = dataEpoch;
    loading = (async () => {
      const rows = new Map();
      for (let offset = 0;; offset += SIZE) {
        const batch = await loadPage(offset);
        if (epoch !== dataEpoch) return [];
        if (!Array.isArray(batch)) throw new Error('Unexpected board page');
        const before = rows.size;
        for (const row of batch) rows.set(idOf(row),row);
        if (batch.length < SIZE) break;
        if (rows.size === before) throw new Error('Board page did not advance');
      }
      records = [...rows.values()];
      return records;
    })().finally(() => { if (epoch === dataEpoch) loading = null; });
    return loading;
  }

  function matching() {
    return (records || []).map((row,index) => ({row,number:records.length-index})).filter(({row}) =>
      (!filters.status || statusMatches(row,filters.status)) && (!filters.trade || boardTrade(trade(row)) === filters.trade) &&
      boardMatches(searchFields.map(get => get(row)),phone(row),filters.query));
  }

  function moveTo(row, fromList) {
    const id = idOf(row);
    if (fromList) {
      returnFocus = id;
      listScroll = scroller.scrollTop;
    }
    const hash = adminDeepLink(routeOf(row),id);
    if (fromList) history.pushState({boardFrom:listHash},'',hash);
    else history.replaceState(history.state,'',hash);
    showDetail(id,row,true);
  }

  function showListAction() {
    if (history.state?.boardFrom === listHash) {
      history.back();
    } else {
      history.replaceState(null,'',listHash);
      activate();
    }
  }

  function updateNeighbors() {
    if (detailProgress) {
      const total = records?.length || 0;
      const pending = records?.filter(row => actionable?.(row)).length || 0;
      detailProgress.textContent = `${total}건 중 ${total - pending}건 확인`;
      detailProgress.hidden = !actionable || !total;
    }
    if (!previous || !next) return;
    const filtered = matching().map(entry => entry.row);
    const rows = filtered.some(row => idOf(row) === activeId) ? filtered : records || [];
    const index = rows.findIndex(row => idOf(row) === activeId);
    previous.disabled = index <= 0;
    next.disabled = index < 0 || index >= rows.length-1;
    previous.onclick = index > 0 ? () => moveTo(rows[index-1],false) : null;
    next.onclick = index >= 0 && index < rows.length-1 ? () => moveTo(rows[index+1],false) : null;
  }

  function restoreList() {
    if (!returning || list.hidden) return;
    returning = false;
    const control = [...results.querySelectorAll('[data-board-id]')].find(item => item.dataset.boardId === returnFocus);
    (control || heading).focus({preventScroll:true});
    if (control) scroller.scrollTop = listScroll;
    else heading.scrollIntoView({block:'nearest'});
  }

  // Only rows on the visible page can be picked, so nothing unseen is ever changed.
  function renderBulk(shown) {
    const rows = shown.filter(row => bulk.can?.(row) ?? true);
    const ids = new Set(rows.map(idOf));
    for (const id of picked) if (!ids.has(id)) picked.delete(id);
    bulkBar.hidden = !rows.length;
    const all = el('input');
    all.type = 'checkbox';
    const allLabel = el('label',null,'board-check');
    allLabel.append(all,'이 쪽 모두 고르기');
    const count = el('span');
    count.setAttribute('role','status');
    const actions = bulk.statuses.map(([value,text],index) => [value,button(text,() => applyBulk(rows,value),!index)]);
    const sync = () => {
      all.checked = picked.size === rows.length;
      all.indeterminate = picked.size > 0 && !all.checked;
      count.textContent = picked.size ? `${picked.size}건 고름` : '';
      for (const [,control] of actions) control.hidden = !picked.size;
      for (const [value,control] of actions) control.disabled = !rows.some(row => picked.has(idOf(row)) && row.status !== value);
      for (const box of results.querySelectorAll('[data-board-pick]')) box.checked = picked.has(box.dataset.boardPick);
    };
    all.addEventListener('change',() => {
      picked.clear();
      if (all.checked) ids.forEach(id => picked.add(id));
      sync();
    });
    bulkBar.replaceChildren(allLabel,...actions.map(([,control]) => control),count);
    return sync;
  }

  function pickCell(row, sync) {
    const cell = el('td');
    cell.setAttribute('role','cell');
    cell.dataset.boardColumn = 'pick';
    if (bulk.can && !bulk.can(row)) return cell;
    const label = el('label',null,'board-check');
    const box = el('input');
    box.type = 'checkbox';
    box.dataset.boardPick = idOf(row);
    box.setAttribute('aria-label',`${boardText(detailTitle(row))} 고르기`);
    box.addEventListener('change',() => {
      if (box.checked) picked.add(idOf(row)); else picked.delete(idOf(row));
      sync();
    });
    label.append(box);
    cell.append(label);
    return cell;
  }

  async function applyBulk(rows, value) {
    const targets = rows.filter(row => picked.has(idOf(row)) && row.status !== value);
    const parts = [form,bulkBar,results,pager];
    parts.forEach(part => {part.inert = true;});
    notice.textContent = `${targets.length}건을 바꾸는 중입니다.`;
    try {
      const unknown = [];
      const failed = new Set((await bulk.apply(targets,value,unknown)).map(idOf));
      picked.clear();
      failed.forEach(id => picked.add(id));
      const done = targets.length-failed.size-unknown.length;
      const saved = [done && `${done}건을 ${statuses[value]} 상태로 바꿨습니다.`,
        failed.size && `${failed.size}건은 바꾸지 못했습니다. 다시 눌러 주세요.`,
        unknown.length && `${unknown.length}건은 바뀌었는지 확인하지 못했습니다. 목록의 상태를 먼저 확인해 주세요.`].filter(Boolean).join(' ');
      if (activeId) { ++dataEpoch; loading = records = null; void ensureList(); }
      else { await refresh(saved); if (!list.hidden) heading.focus({preventScroll:true}); }
    } finally { parts.forEach(part => {part.inert = false;}); }
  }

  function renderList() {
    const rows = matching();
    const totalPages = Math.max(1,Math.ceil(rows.length/SIZE));
    page = Math.min(page,totalPages);
    const count = records.filter(isNew).length;
    const filtered = Object.values(filters).some(Boolean) ? `, 검색 결과 ${rows.length}건` : '';
    notice.textContent = `모두 ${records.length}건, ${newLabel} ${count}건${filtered}${warning()}`;
    results.replaceChildren();
    pager.replaceChildren();
    const shown = rows.slice((page-1)*SIZE,page*SIZE);
    const syncBulk = bulk ? renderBulk(shown.map(({row}) => row)) : null;
    if (!rows.length) {
      results.append(el('p',records.length ? '조건에 맞는 글이 없습니다. 검색 조건을 바꿔 보세요.' : '아직 받은 글이 없습니다.'));
      restoreList();
      return;
    }
    const table = el('table',null,'board-list-table');
    table.setAttribute('role','table');
    table.setAttribute('aria-label',title);
    const headerRow = table.createTHead().insertRow();
    for (const [,label] of bulk ? [['pick','고르기'],...columns] : columns) {
      const cell = el('th',label);
      cell.scope = 'col';
      headerRow.append(cell);
    }
    const body = table.createTBody();
    for (const {row,number} of shown) {
      const tr = body.insertRow();
      tr.setAttribute('role','row');
      if (bulk) tr.append(pickCell(row,syncBulk));
      for (const [key,label,get] of columns) {
        const cell = tr.insertCell();
        cell.setAttribute('role','cell');
        cell.dataset.boardColumn = key;
        const value = key === 'index' ? number : key === 'status' ? statuses[row.status] : get?.(row);
        if (key === 'title') {
          const control = button(boardText(value),() => moveTo(row,true));
          control.classList.add('board-title-link');
          control.dataset.boardId = idOf(row);
          cell.append(control);
        } else if (key === 'reviewActions' && listActions) {
          const bar = el('div',null,'board-bar');
          const show = () => moveTo(row,true);
          listActions(row,bar,{button,show,message:text => {notice.textContent = text;},
            advanceAfterAction:() => advanceAfterAction(idOf(row),true)});
          cell.append(bar);
        } else if (key === 'trade') {
          const tag = boardTrade(trade(row));
          cell.append(el('span',boardText(tag),`board-trade board-trade-${trades[tag] || 'other'}`));
        } else {
          if (key === 'status' && isNew(row)) cell.classList.add('board-new');
          const text = el('span',boardText(value));
          if (!['name','status','index','date','phone','kind'].includes(key)) {
            const mobileLabel = el('span',`${label} `,'board-mobile-label');
            cell.append(mobileLabel);
          }
          cell.append(text);
        }
      }
    }
    results.append(table);
    syncBulk?.();
    if (totalPages > 1) {
      const go = target => { page = target; renderList(); heading.focus(); };
      const back = button('이전 쪽',() => go(page-1));
      back.disabled = page === 1;
      pager.append(back);
      const visible = [...new Set([1,...[page-2,page-1,page,page+1,page+2].filter(n => n > 1 && n < totalPages),totalPages])];
      visible.forEach((n,index) => {
        if (index && n > visible[index-1]+1) pager.append(el('span','…'));
        const item = button(String(n),() => go(n));
        item.setAttribute('aria-label',`${n}쪽`);
        if (page === n) item.setAttribute('aria-current','page');
        pager.append(item);
      });
      const advance = button('다음 쪽',() => go(page+1));
      advance.disabled = page === totalPages;
      pager.append(advance);
    }
    restoreList();
  }

  async function ensureList() {
    const epoch = dataEpoch;
    if (!records) { notice.textContent = '목록을 불러오는 중입니다.'; bulkBar.hidden = true; results.replaceChildren(); pager.replaceChildren(); }
    try {
      await getRows();
      if (epoch !== dataEpoch) return;
      if (!list.hidden) renderList();
      else updateNeighbors();
    } catch {
      if (epoch !== dataEpoch) return;
      notice.textContent = '목록을 불러오지 못했습니다.';
      const retry = button('다시 시도',ensureList);
      results.replaceChildren(retry);
      if (returning && !list.hidden) { returning = false; retry.focus(); }
      if (!detail.hidden && previous) {
        blank.replaceChildren('이전 글과 다음 글을 불러오지 못했습니다. ',button('다시 시도',async () => {
          blank.textContent = '';
          await ensureList();
        }));
      }
    }
  }

  function advanceAfterAction(id,fromList = false) {
    const queue = (records || []).filter(item => actionable?.(item));
    const index = queue.findIndex(item => idOf(item) === id);
    const target = index < 0 ? null : queue[index + 1] || queue[index - 1] || null;
    if (!target) return refresh();
    ++dataEpoch;
    loading = records = null;
    moveTo(target,fromList);
  }

  // The row is gone for good, so its page must not stay open or come back.
  async function leaveRemoved(text) {
    invalidateRows();
    picked.delete(activeId);
    returnFocus = '';
    history.replaceState(null,'',listHash);
    await activate();
    if (!list.hidden) notice.textContent = `${text} ${notice.textContent}`;
  }

  function renderDetail(row, focus, savedMessage = '') {
    const epoch = viewEpoch;
    const bar = el('div',null,'board-bar');
    const header = el('div',null,'board-bar board-top');
    const name = el('h2',`${title} 상세`);
    name.tabIndex = -1;
    detailProgress = el('p',null,'board-detail-progress');
    detailProgress.setAttribute('aria-label','검토 진행');
    detailProgress.hidden = true;
    header.append(name,detailProgress,sizeButton());
    const subject = el('h3',boardText(detailTitle(row)),'board-subject');
    const live = el('p',savedMessage,'board-notice');
    live.setAttribute('role','status');
    const isCurrent = () => epoch === viewEpoch && activeId === idOf(row) && root.getClientRects().length > 0;
    const message = (text,error) => {
      if (!isCurrent()) return;
      live.textContent = text;
      live.classList.toggle('board-error',Boolean(error));
    };
    const updateAfterAction = () => {
      if (isCurrent()) return refresh(live.textContent);
      invalidateRows();
      // Refresh a visible list, but never rebuild a different open detail.
      if (!list.hidden && root.getClientRects().length) return ensureList();
    };
    const ctx = {refresh:updateAfterAction,message,button,select,isCurrent,
      advanceAfterAction:() => isCurrent() ? advanceAfterAction(idOf(row)) : updateAfterAction(),
      removed:text => isCurrent() ? leaveRemoved(text) : updateAfterAction()};
    const number = String(phone(row) || '').trim();
    if (/^\+?[0-9\s().-]+$/.test(number) && /\d/.test(number)) {
      const dial = number.replace(/[^+\d]/g,'');
      for (const [protocol,text] of [['tel','전화하기'],['sms','문자 보내기']]) {
        const link = el('a',text,`board-control${protocol === 'tel' ? ' board-primary' : ''}`);
        link.href = `${protocol}:${dial}`;
        bar.append(link);
      }
      bar.append(button('번호 복사',async () => {
        try { await navigator.clipboard.writeText(number); message('번호를 복사했습니다.'); }
        catch { message('번호를 복사하지 못했습니다. 아래 전화번호를 길게 눌러 복사해 주세요.',true); }
      }));
    }
    renderActions?.(row,bar,ctx);
    bar.append(button('목록',showListAction));
    const extra = el('div',null,'board-extra');
    const bottom = el('nav',null,'board-bar board-bottom');
    bottom.setAttribute('aria-label','다른 글 보기');
    previous = el('button','이전 글','board-control');
    next = el('button','다음 글','board-control');
    previous.type = next.type = 'button';
    bottom.append(previous,button('목록',showListAction),next);
    blank.textContent = '';
    detail.replaceChildren(header,subject,bar,live,boardDetailTable(detailFields(row),`${title} 내용`),extra,blank,bottom);
    renderExtra?.(row,extra,ctx);
    updateNeighbors();
    if (focus && root.getClientRects().length) { scroller.scrollTop = 0; name.focus({preventScroll:true}); }
  }

  async function showDetail(id, row = null, focus = false, savedMessage = '') {
    const epoch = ++viewEpoch;
    activeId = id;
    previous = next = detailProgress = null;
    list.hidden = true;
    detail.hidden = false;
    function progress(text, retry) {
      const name = el('h2',`${title} 상세`);
      name.tabIndex = -1;
      const state = el('p',text);
      state.setAttribute('role','status');
      detail.replaceChildren(name,state);
      const bar = el('div',null,'board-bar');
      if (retry) bar.append(button('다시 시도',() => showDetail(id,null,true,savedMessage)));
      bar.append(button('목록',showListAction));
      detail.append(bar);
      if (focus && root.getClientRects().length) { scroller.scrollTop = 0; name.focus({preventScroll:true}); }
    }
    if (row) renderDetail(row,focus,savedMessage);
    else {
      progress('글을 불러오는 중입니다.');
      try {
        const found = await loadOne(id);
        if (epoch !== viewEpoch) return;
        if (found) renderDetail(found,focus,savedMessage);
        else progress('이 글을 찾지 못했습니다. 목록에서 확인해 주세요.',true);
      } catch {
        if (epoch === viewEpoch) progress('글을 불러오지 못했습니다.',true);
      }
    }
    if (epoch === viewEpoch && !records) void ensureList();
  }

  function activate(id = '', requestedStatus, query = '') {
    if (requestedStatus !== undefined) {
      status.value = requestedStatus;
      deal.value = '';
      search.value = query;
      filters = {status: status.value,query};
      page = 1;
    }
    if (id) {
      activated = true;
      if (id !== activeId || detail.hidden) return showDetail(id,null,true);
      return;
    }
    returning = Boolean(activeId);
    activeId = '';
    ++viewEpoch;
    detail.hidden = true;
    detail.replaceChildren();
    list.hidden = false;
    if ((!activated || requestedStatus !== undefined) && root.getClientRects().length) {
      heading.focus({preventScroll:true});
      activated = true;
    }
    return ensureList();
  }
  function invalidateRows() {
    ++dataEpoch;
    loading = records = null;
  }
  async function refresh(savedMessage = '', focus = true) {
    invalidateRows();
    if (activeId) return showDetail(activeId,null,focus,savedMessage);
    await ensureList();
    if (savedMessage && records && !list.hidden) notice.textContent = `${savedMessage} ${notice.textContent}`;
  }
  form.addEventListener('submit',event => {
    event.preventDefault();
    filters = {status:status.value,trade:deal.value,query:search.value};
    page = 1;
    void ensureList();
  });
  // pushState detail navigation has no hashchange; Back/Forward is routed by the dashboard.
  return {activate,refresh};
}
