import {registryReviewReasons} from './adminMemberOffices.mjs';
import {publicationEligibility} from './adminListingPresentation.mjs';

const HOUR = 3600000;
const MISSING = ['PGRST202', '42883', '42P01'];
// A feature whose tables are not installed yet has no work to show; any other
// failure must stay visible as unknown.
export function notOpenedYet(error) {
  return MISSING.includes(error?.code);
}
export function checkedCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unknown count');
  return value;
}

export function queueTasks(rows, now = Date.now()) {
  if (!Array.isArray(rows)) throw new Error('Unknown queue');
  let notices = 0, moderation = 0, reconfirm = 0, earliest = Infinity;
  const localDay = timestamp => Math.floor((timestamp + 9 * HOUR) / (24 * HOUR));
  for (const row of rows) {
    if (row.notice_received_at) {
      const received = Date.parse(row.notice_received_at);
      if (!Number.isFinite(received)) throw new Error('Unknown notice date');
      notices++;
      earliest = Math.min(earliest, localDay(received) + 3);
    }
    if (row.status === 'paused' || Number(row.open_reports) > 0 || row.notice_received_at) moderation++;
    if (row.status === 'active' && now - Date.parse(row.last_confirmed_at) >= 25 * 24 * HOUR) reconfirm++;
  }
  return {notices, remainingDays: notices ? earliest - localDay(now) : null, moderation, reconfirm};
}

export function listingTasks(rows, now = Date.now()) {
  if (!Array.isArray(rows)) throw new Error('Unknown listings');
  let stale = 0, lotteEligible = 0;
  for (const row of rows) {
    if (row.closed_at) continue;
    const verified = Date.parse(row.last_verified_at || '');
    if (!Number.isFinite(verified) || now - verified >= 30 * 24 * HOUR) stale++;
    if (row.visibility === '롯데부동산' && publicationEligibility(row).eligible) lotteEligible++;
  }
  return {stale, lotteEligible};
}

export async function loadAllListingPages(loadPage, pageSize = 50) {
  const first = await loadPage({page:1,pageSize});
  if (!first?.ok || !Array.isArray(first.data)) throw new Error('Unknown listings');
  const total = Number.isSafeInteger(first.meta?.total) ? first.meta.total : first.data.length;
  const rows = [...first.data];
  for (let page = 2; rows.length < total; page += 1) {
    const response = await loadPage({page,pageSize});
    if (!response?.ok || !Array.isArray(response.data)) throw new Error('Unknown listings');
    rows.push(...response.data);
    if (!response.data.length) break;
  }
  if (rows.length < total) throw new Error('Incomplete listings');
  return rows;
}

export function mountAdminToday(root, {api, stats, listings, onListingFilter, onInquiryFilter, onTaskCount, onFeatureAvailable} = {}) {
  const opened = async load => {
    if (!await api.readiness()) throw Object.assign(new Error('Not opened'),{code:MISSING[0]});
    return load();
  };
  // 값을 객체로 감싼다: api.list는 0을 빈 목록으로 바꾼다.
  const count = (name,args) => api.list(async client => {
    const {count: total,error} = await client.rpc(name,args,{count:'exact',head:true});
    return {data:{total},error};
  }).then(({total}) => checkedCount(total));
  const queue = () => api.rpc('admin_member_listing_queue').then(rows => queueTasks(rows));
  const urgent = [
    ['새 문의','inquiries','inquiries',stats,n => [checkedCount(n)],'답하기',{inquiryStatus:'unread'}],
    ['기한 있는 일','pf-member-queue','queue',queue,row => [row.notices,row.remainingDays === null ? '' : row.remainingDays < 0 ? '기한 지남' : row.remainingDays === 0 ? '오늘까지' : `${row.remainingDays}일 남음`],'확인하기'],
    ['전화·방문 접수','pf-intake','intake',() => opened(() => api.rpc('admin_count_new_intake_items')),n => [checkedCount(n)],'확인하기'],
    ['집 내놓기 요청','pf-requests','requests',() => opened(() => count('admin_list_listing_requests',{status_filter:'new'})),n => [checkedCount(n)],'확인하기'],
    ['신고나 통보로 멈춘 매물','pf-member-queue','queue',queue,row => [row.moderation - row.notices],'확인하기'],
    ['사무소 사람 확인','pf-offices','offices',() => api.rpc('admin_list_offices'),rows => [rows.filter(row => registryReviewReasons(row).length > 0).length],'확인하기'],
    ...(listings ? [['확인한 지 30일 지난 매물','properties','listings',listings,row => [listingTasks(row).stale],'확인하기',{ageDays:30}]] : []),
    ['다시 확인할 회원 매물','pf-member-queue','queue',queue,row => [row.reconfirm],'확인하기'],
  ];
  const suggestionBox = root.parentElement?.querySelector('[data-admin-today-suggestions]');
  const suggestionRoot = suggestionBox?.querySelector('ul');
  const suggestions = listings && suggestionRoot ? [
    ['잠실살이로 옮길 수 있는 매물','properties','listings',listings,row => [listingTasks(row).lotteEligible],'살펴보기',{visibility:'롯데부동산',eligibleOnly:true}],
  ] : [];
  const bySource = new Map();
  function addTask(target, task, suggested = false) {
    const [label,section,key,load,result,actionLabel,actionFilter] = task;
    const li = document.createElement('li');
    const what = document.createElement('span');
    const status = document.createElement('span');
    const action = document.createElement('a');
    const retry = document.createElement('button');
    what.textContent = label;
    status.setAttribute('role','status');
    action.href = `#${section}`;
    action.className = 'admin-btn admin-btn--ghost';
    action.textContent = actionLabel;
    if (actionFilter?.inquiryStatus) action.addEventListener('click',() => onInquiryFilter?.(actionFilter.inquiryStatus));
    else if (actionFilter) action.addEventListener('click',() => onListingFilter?.(actionFilter));
    retry.type = 'button';
    retry.className = 'admin-btn admin-btn--ghost';
    retry.textContent = '다시 시도';
    retry.setAttribute('aria-label',`${label} 다시 시도`);
    retry.addEventListener('click',() => refresh(key));
    li.append(what,status,action,retry);
    target.append(li);
    if (!bySource.has(key)) bySource.set(key,{load,items:[],pending:false});
    bySource.get(key).items.push({li,status,action,retry,result,section,suggested,label});
  }
  urgent.forEach(task => addTask(root,task));
  suggestions.forEach(task => addTask(suggestionRoot,task,true));
  function updateEmptyStates() {
    root.nextElementSibling.hidden = [...root.children].some(row => !row.hidden);
    if (suggestionBox) suggestionBox.hidden = ![...suggestionRoot.children].some(row => !row.hidden);
  }
  async function refresh(key) {
    const source = bySource.get(key);
    if (source.pending) return;
    source.pending = true;
    for (const {li,status,action,retry} of source.items) {
      li.hidden = false;
      action.hidden = true;
      retry.hidden = true;
      status.textContent = '불러오는 중';
    }
    try {
      const value = await source.load();
      const results = source.items.map(({result}) => result(value));
      source.items.forEach(({li,status,action,retry,section,label},i) => {
        const [number,detail] = results[i];
        li.hidden = number === 0;
        status.textContent = detail ? `${number}건 (${detail})` : `${number}건`;
        action.hidden = number === 0;
        retry.hidden = true;
        onTaskCount?.(`${section}:${i}:${label}`, number);
        onFeatureAvailable?.(section, true);
      });
    } catch (error) {
      const closed = notOpenedYet(error);
      for (const {li,status,action,retry,section} of source.items) {
        li.hidden = closed;
        status.textContent = '불러오지 못함';
        action.hidden = true;
        retry.hidden = closed;
        if (closed) onFeatureAvailable?.(section, false);
      }
    } finally {
      source.pending = false;
      updateEmptyStates();
    }
  }
  return () => { for (const key of bySource.keys()) void refresh(key); };
}
