import {checkpointDue} from './adminRequestCheckpoint.mjs';
import {registryReviewReasons} from './adminMemberOffices.mjs';
import {listingTab} from './adminListingList.mjs';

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
  let stale = 0, hidden = 0;
  for (const row of rows) {
    if (row.closed_at) continue;
    const verified = Date.parse(row.last_verified_at || '');
    if (!Number.isFinite(verified) || now - verified >= 30 * 24 * HOUR) stale++;
    if (listingTab(row) === 'hidden') hidden++;
  }
  return {stale, hidden};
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

export function mountAdminToday(root, {api, stats, listings, siteCounts, feedbackCount, siteMarks, importedCount, onImportedWaiting, importedDue, onImportedDue, jointReviews, onJointReview, portalReminders, onPortalReminder, seekMatches, checkpoints, visitCounts, officeJoinCount, ownerChecks, onOwnerChecks, onListingFilter, onInquiryFilter, onTaskCount} = {}) {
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
    ...(feedbackCount ? [['읽지 않은 사이트 의견','site-feedback','feedback',feedbackCount,n => [checkedCount(n)],'읽기']] : []),
    ['기한 있는 일','pf-member-queue','queue',queue,row => [row.notices,row.remainingDays === null ? '' : row.remainingDays < 0 ? '기한 지남' : row.remainingDays === 0 ? '오늘까지' : `${row.remainingDays}일 남음`],'확인하기'],

    ['집 내놓기 요청','pf-requests','requests',() => opened(() => count('admin_list_listing_requests',{status_filter:'new'})),n => [checkedCount(n)],'확인하기'],
    ...(importedCount ? [['확인 전인 가져온 매물','imported-listings','imported',importedCount,n => [checkedCount(n)],'확인하기']] : []),
    ...(importedDue ? [['광고를 다시 확인할 매물','imported-listings','importedDue',importedDue,n => [checkedCount(n)],'확인하기']] : []),
    ...(seekMatches ? [['맞는 매물이 있는 손님','match-intros','seeks',seekMatches,n => [checkedCount(n)],'확인하기']] : []),
    ...(checkpoints ? [
      ['연락할 집 구하는 손님','seek-requests','checkpoints',checkpoints,rows => [checkpointDue(rows,'seek')],'확인하기'],
      ['다시 확인할 집 내놓기 요청','pf-requests','checkpoints',checkpoints,rows => [checkpointDue(rows,'owner')],'확인하기'],
    ] : []),
    ...(visitCounts ? [
      ['집 보기','seek-requests','visits',visitCounts,([pending,today]) => [checkedCount(pending)+checkedCount(today),`새 요청 ${pending}건, 오늘 약속 ${today}건`],'확인하기'],
      ['전화번호를 지울지 확인할 집 보기 요청','seek-requests','visits',visitCounts,([,,review=0]) => [checkedCount(review)],'확인하기',null,true],
    ] : []),
    ...(officeJoinCount ? [['함께하고 싶다는 사무소','office-joins','officeJoins',officeJoinCount,n => [checkedCount(n)],'확인하기',null,'곳']] : []),
    ...(officeJoinCount ? [['신청 끝난 사무소 연락처 지우기','office-joins-forget','officeJoinsForget',() => officeJoinCount(true),n => [checkedCount(n)],'확인하기',null,'건']] : []),
    ...(siteMarks ? [['어제 방문자 구분값 지우기','pf-metrics','siteMarks',siteMarks,n => [checkedCount(n)],'확인하기',null,'건']] : []),
    ['신고나 통보로 멈춘 매물','pf-member-queue','queue',queue,row => [row.moderation - row.notices],'확인하기'],
    ['다시 확인할 사무소','pf-offices','offices',() => api.rpc('admin_list_offices'),rows => [rows.filter(row => registryReviewReasons(row).length > 0).length],'확인하기'],
    ...(listings ? [['확인한 지 30일 지난 매물','properties','listings',listings,row => [listingTasks(row).stale],'확인하기',{ageDays:30}]] : []),
    ...(ownerChecks ? [['집주인이 답했어요','dashboard','owners',ownerChecks,rows => [rows.length, `답변 ${rows.filter(row => !row.overdue).length}, 3일 미응답 ${rows.filter(row => row.overdue).length}`],'확인하기']] : []),
    ['다시 확인할 회원 매물','pf-member-queue','queue',queue,row => [row.reconfirm],'확인하기'],
    ...(jointReviews ? [['공개 허락을 다시 확인할 공동중개 매물','joint-listings','joint',jointReviews,rows => [rows.filter(row => row.needs_review).length],'확인하기']] : []),
    ...(portalReminders ? [['다른 곳에서 고쳐야 해요','dashboard','portal',portalReminders,rows => [rows.filter(row => row.state === 'update').length],'확인하기',{portalState:'update'}],
      ['다른 곳에서 내려야 해요','dashboard','portal',portalReminders,rows => [rows.filter(row => row.state === 'remove').length],'확인하기',{portalState:'remove'}]] : []),
  ];
  const suggestionBox = root.parentElement?.querySelector('[data-admin-today-suggestions]');
  const suggestionRoot = suggestionBox?.querySelector('ul');
  const suggestions = listings && suggestionRoot ? [
    ['손님에게 안 보이는 매물','properties','listings',listings,row => [listingTasks(row).hidden],'살펴보기',{tab:'hidden'}],
  ] : [];
  const tidyBox = root.parentElement?.querySelector('[data-admin-today-tidy]');
  const tidyRoot = tidyBox?.querySelector('ul');
  const loading = root.parentElement?.querySelector('[data-today-loading]');
  const bySource = new Map();
  // The same words as the menu, so a row tells where the work lives.
  const AREA = {inquiries:'손님',seeks:'손님',checkpoints:'손님',visits:'손님',requests:'매물',imported:'매물',importedDue:'매물',listings:'매물',owners:'매물',queue:'매물',joint:'매물',portal:'매물',
    offices:'사무소',officeJoins:'사무소',officeJoinsForget:'사무소',feedback:'사이트',siteMarks:'사이트'};
  const reasons = {
    inquiries:'아직 읽지 않은 문의를 확인하고 답해 주세요.',
    feedback:'잠실살이를 쓰면서 남긴 의견을 읽어 주세요.',
    requests:'손님이 집을 내놓고 싶다고 요청했어요.',
    imported:'손님에게 보이기 전에 가져온 내용을 확인해 주세요.',
    importedDue:'광고 종료일이 가까워졌거나 지났는지, 가격과 입주일이 바뀌었는지 확인해 주세요.',
    seeks:'소개할지 아직 정하지 않은 손님입니다.',
    checkpoints:'아직 연락하지 않았거나 다시 확인하기로 한 날이 됐어요.',
    listings:'아직 거래할 수 있는 매물인지 확인해 주세요.',
    owners:'집주인 답변과 3일 넘게 답이 없는 매물을 살펴보세요.',
    offices:'등록 정보나 사무소 사람을 확인해 주세요.',
    queue:'확인할 이유와 기한을 살펴보고 필요한 처리를 해 주세요.',
    joint:'공개 중인 연결 매물을 확인하고 필요하면 내려 주세요.',
    portal:'직방·다방·네이버부동산의 광고를 확인하고 처리 결과를 기록하세요.',
  };
  function addTask(target, task, suggested = false) {
    const [label,section,key,load,result,actionLabel,actionFilter,inlineCount] = task;
    const li = document.createElement('li');
    li.hidden = true;
    const what = document.createElement('div');
    const title = document.createElement('strong');
    const reason = document.createElement('p');
    const status = document.createElement('span');
    const action = document.createElement('a');
    const retry = document.createElement('button');
    title.textContent = label;
    reason.textContent = suggested ? '어느 매물 목록에도 나오지 않아요. 잠실살이에 올리거나 거래 완료로 바꿔 주세요.' : reasons[key];
    what.append(title);
    if (AREA[key]) what.setAttribute('data-area',AREA[key]);
    if (!inlineCount && key !== 'visits') what.append(reason);
    status.setAttribute('role','status');
    action.href = `#${section}`;
    action.className = 'admin-btn admin-btn--ghost';
    action.textContent = actionLabel;
    if (actionFilter?.portalState) action.addEventListener('click',event => {event.preventDefault(); onPortalReminder?.(actionFilter.portalState);});
    else if (actionFilter?.inquiryStatus) action.addEventListener('click',() => onInquiryFilter?.(actionFilter.inquiryStatus));
    else if (actionFilter) action.addEventListener('click',() => onListingFilter?.(actionFilter));
    else if (key === 'joint') action.addEventListener('click',() => onJointReview?.());
    else if (key === 'imported') action.addEventListener('click',() => onImportedWaiting?.());
    else if (key === 'importedDue') action.addEventListener('click',() => onImportedDue?.());
    else if (key === 'owners') action.addEventListener('click',event => {event.preventDefault(); onOwnerChecks?.();});
    retry.type = 'button';
    retry.className = 'admin-btn admin-btn--ghost';
    retry.textContent = '다시 시도';
    retry.setAttribute('aria-label',`${label} 다시 시도`);
    retry.addEventListener('click',() => refresh(key));
    li.append(what,status,action,retry);
    target.append(li);
    if (!bySource.has(key)) bySource.set(key,{load,items:[],pending:false});
    // 가져온 매물 is a list inside 우리 매물.
    const badge = key === 'imported' ? 'properties' : ['inquiries','requests','feedback'].includes(key) ? section : null;
    bySource.get(key).items.push({li,status,action,retry,result,badge,title,label,inlineCount});
  }
  // Clearing old contact details and visit marks is housekeeping, so it stays folded below the day's work.
  const housekeeping = ['officeJoinsForget','siteMarks'];
  urgent.forEach(task => addTask(tidyRoot && (housekeeping.includes(task[2]) || task[7] === true) ? tidyRoot : root,task));
  suggestions.forEach(task => addTask(suggestionRoot,task,true));
  function updateEmptyStates() {
    const waiting = [...bySource.values()].some(source => source.pending);
    root.nextElementSibling.hidden = waiting || [...root.children].some(row => !row.hidden);
    if (loading) loading.hidden = !waiting || [...root.children].some(row => !row.hidden);
    if (tidyBox) tidyBox.hidden = ![...tidyRoot.children].some(row => !row.hidden);
    if (suggestionBox) suggestionBox.hidden = ![...suggestionRoot.children].some(row => !row.hidden);
  }
  async function refresh(key) {
    const source = bySource.get(key);
    if (source.pending) { if (['portal','seeks','checkpoints','visits','officeJoins','officeJoinsForget','owners','feedback','imported','importedDue'].includes(key)) source.again = true; return; }
    source.pending = true;
    for (const {li,status,action,retry,badge,inlineCount,title,label} of source.items) {
      if (badge) onTaskCount?.(badge,null);
      action.hidden = true;
      retry.hidden = true;
      title.textContent = label;
      status.hidden = false;
      status.textContent = '불러오는 중';
    }
    updateEmptyStates();
    try {
      const value = await source.load();
      const results = source.items.map(({result}) => result(value));
      source.items.forEach(({li,status,action,retry,badge,title,label,inlineCount},i) => {
        const [number,detail] = results[i];
        li.hidden = number === 0;
        if (inlineCount) {
          title.textContent = `${label} ${number}${inlineCount === true ? '건' : inlineCount}`;
          status.hidden = true;
        }
        status.textContent = detail ? `${number}건 (${detail})` : `${number}건`;
        action.hidden = number === 0;
        retry.hidden = true;
        if (badge) onTaskCount?.(badge,number);
      });
    } catch (error) {
      const closed = notOpenedYet(error);
      for (const {li,status,action,retry,inlineCount} of source.items) {
        li.hidden = closed || inlineCount === true;
        status.textContent = '불러오지 못함';
        action.hidden = true;
        retry.hidden = closed;

      }
    } finally {
      source.pending = false;
      updateEmptyStates();
      if (source.again) {source.again = false; void refresh(key);}
    }
  }
  let sitesPending = false;
  async function refreshSites() {
    if (!siteCounts || sitesPending) return;
    sitesPending = true;
    const nodes = [...root.parentElement.querySelectorAll('[data-site-count]')];
    for (const node of nodes) node.textContent = '불러오는 중';
    try {
      const counts = await siteCounts();
      for (const node of nodes) {
        const count = counts[node.dataset.siteCount];
        node.textContent = Number.isSafeInteger(count) && count >= 0 ? `${count}건` : '수를 확인하지 못했습니다.';
      }
    } catch {
      for (const node of nodes) node.textContent = '수를 확인하지 못했습니다.';
    } finally { sitesPending = false; }
  }
  return key => {
    if (typeof key === 'string' && bySource.has(key)) {void refresh(key); return;}
    for (const key of bySource.keys()) void refresh(key);
    void refreshSites();
  };
}
