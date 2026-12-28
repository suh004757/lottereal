const REVIEW_STATUSES = new Set(['ours', 'not_ours']);

export const HOME_TYPES = ['아파트', '오피스텔', '빌라', '단독주택', '상가주택'];
export const AREA_BANDS = ['전용 40㎡ 미만', '전용 40~60㎡', '전용 60~85㎡', '전용 85㎡ 초과'];
const DEAL_TYPES = new Set(['매매','전세','월세','단기임대']);
const SONGPA_DONGS = new Set(['잠실동','신천동','삼전동','석촌동','송파동','방이동','가락동','문정동','장지동','위례동','오금동','오륜동','마천동','거여동','풍납동']);

const text = (value, limit = 160) => String(value ?? '').normalize('NFKC').trim().slice(0, limit);
const isMonth = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isDay = value => /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value);
const isOpen = group => group.status === 'waiting';
const IMPORT_FIELDS = ['source','source_ref','deal_type','price_text','dong','lot','advertised_on'];

export function normalizeDealGroups(value) {
  const source = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(source)) throw new Error('Unknown deal groups');
  return source.map(group => ({
    id: text(group?.id, 80), status: text(group?.status, 24),
    deal_month: text(group?.deal_month, 7), home_type: text(group?.home_type, 40), area_band: text(group?.area_band, 40),
    candidates: Array.isArray(group?.candidates) ? group.candidates.map(candidate => ({
      id: text(candidate?.id, 80), source: text(candidate?.source, 40), source_ref: text(candidate?.source_ref, 160),
      deal_type: text(candidate?.deal_type, 20), price_text: text(candidate?.price_text, 80), dong: text(candidate?.dong, 40),
      lot: text(candidate?.lot, 40), advertised_on: text(candidate?.advertised_on, 10),
    })).filter(candidate => candidate.id) : [],
  })).filter(group => group.id && group.candidates.length);
}

export function dealFilterOptions(groups) {
  const values = key => [...new Set(groups.flatMap(group => group.candidates.map(candidate => candidate[key]).filter(Boolean)))].sort((a,b) => a.localeCompare(b, 'ko'));
  return {
    dongs: values('dong'),
    years: [...new Set(groups.flatMap(group => group.candidates.map(candidate => /^\d{4}/.exec(candidate.advertised_on)?.[0]).filter(Boolean)))].sort().reverse(),
    dealTypes: values('deal_type'),
  };
}

export function filterDealGroups(groups, filters = {}) {
  const dong = text(filters.dong, 40), year = text(filters.year, 4), dealType = text(filters.dealType, 20);
  return groups.filter(group => group.candidates.some(candidate =>
    (!dong || candidate.dong === dong) && (!year || candidate.advertised_on.startsWith(year)) && (!dealType || candidate.deal_type === dealType)
  ));
}

export function dealProgress(groups) {
  const done = groups.filter(group => !isOpen(group)).length;
  return {done, total:groups.length, percent:groups.length ? Math.round(done / groups.length * 100) : 0};
}

export function judgeDealArgs(groupId, status, values = {}) {
  if (!text(groupId, 80) || !REVIEW_STATUSES.has(status)) throw new Error('판정할 묶음을 확인하지 못했어요.');
  const args = {p_group_id:text(groupId, 80), p_status:status, p_deal_month:null, p_home_type:null, p_area_band:null};
  if (status !== 'ours') return args;
  const month = text(values.deal_month, 7), homeType = text(values.home_type, 40), areaBand = text(values.area_band, 40);
  if (!isMonth(month)) throw new Error('중개한 달을 골라 주세요.');
  if (!HOME_TYPES.includes(homeType)) throw new Error('집 종류를 골라 주세요.');
  if (areaBand && !AREA_BANDS.includes(areaBand)) throw new Error('면적대를 다시 골라 주세요.');
  return {...args, p_deal_month:`${month}-01`, p_home_type:homeType, p_area_band:areaBand || null};
}

export function sanitizeCandidateImport(raw) {
  let rows;
  try { rows = typeof raw === 'string' ? JSON.parse(raw) : raw; }
  catch { throw new Error('JSON 형식을 확인해 주세요.'); }
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('후보를 1건 이상 100건 이하로 넣어 주세요.');
  return rows.map((row,index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`${index + 1}번째 후보 형식을 확인해 주세요.`);
    if (Object.keys(row).length !== IMPORT_FIELDS.length || IMPORT_FIELDS.some(key => typeof row[key] !== 'string')) {
      throw new Error(`${index + 1}번째 후보에는 안내에 나온 항목만 넣어 주세요.`);
    }
    const candidate = {
      source:text(row.source,80), source_ref:text(row.source_ref,160), deal_type:text(row.deal_type,20),
      price_text:text(row.price_text,200), dong:text(row.dong,40), lot:text(row.lot,40), advertised_on:text(row.advertised_on,10),
    };
    const parsedDay = new Date(`${candidate.advertised_on}T00:00:00Z`);
    if (!/^[0-9A-Za-z가-힣._-]+$/u.test(candidate.source) || !/^[0-9A-Za-z._:/-]+$/.test(candidate.source_ref) ||
      !DEAL_TYPES.has(candidate.deal_type) || !candidate.price_text || !SONGPA_DONGS.has(candidate.dong) ||
      !/^(?:산)?[0-9]{1,4}(?:-[0-9]{1,4})?$/.test(candidate.lot) || !isDay(candidate.advertised_on) ||
      Number.isNaN(parsedDay.valueOf()) || parsedDay.toISOString().slice(0,10) !== candidate.advertised_on) {
      throw new Error(`${index + 1}번째 후보의 출처, 출처 번호, 거래 종류, 동, 지번, 광고 날짜를 확인해 주세요.`);
    }
    return candidate;
  });
}

function make(tag, textValue = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = textValue;
  if (className) node.className = className;
  return node;
}

function option(value, label = value) {
  const node = make('option', label);
  node.value = value;
  return node;
}

function labelledSelect(labelText, name) {
  const label = make('label');
  label.append(make('span',labelText));
  const select = make('select');
  select.name = name;
  label.append(select);
  return {label,select};
}

function displayDate(value) {
  if (!isDay(value)) return value || '날짜 없음';
  return `${value.slice(0,4)}년 ${Number(value.slice(5,7))}월 ${Number(value.slice(8,10))}일`;
}

export function mountAdminDeals(root, api, {onCount} = {}) {
  if (!root) return {activate() {}};
  const filterForm = root.querySelector('[data-deal-filters]');
  const progress = root.querySelector('[data-deal-progress]');
  const progressBar = root.querySelector('progress');
  const status = root.querySelector('[data-deal-status]');
  const stage = root.querySelector('[data-deal-stage]');
  const undo = root.querySelector('[data-deal-undo]');
  const importForm = root.querySelector('[data-deal-import]');
  let groups = [], active = false, loading = null, lastJudged = '';
  const deferred = new Set();

  const message = (value, error = false) => {
    status.textContent = value;
    status.dataset.status = error ? 'error' : value ? 'success' : '';
  };
  const controls = disabled => root.querySelectorAll('button, select, input, textarea').forEach(node => { node.disabled = disabled; });
  const currentFilters = () => Object.fromEntries(['dong','year','dealType'].map(name => [name,filterForm.elements.namedItem(name).value]));
  const focusStage = () => { if (active) stage.querySelector('h2, .deal-empty')?.focus(); };

  function fillFilter(name, values, allLabel) {
    const select = filterForm.elements.namedItem(name), previous = select.value;
    select.replaceChildren(option('',allLabel), ...values.map(value => option(value)));
    if (values.includes(previous)) select.value = previous;
  }

  function candidateCard(candidate, groupId, canSplit) {
    const item = make('li','','deal-candidate');
    const heading = make('div','','deal-candidate__heading');
    heading.append(make('strong',`${candidate.dong} ${candidate.lot}`),make('span',candidate.deal_type));
    const facts = make('dl','','deal-candidate__facts');
    for (const [term,value] of [['가격',candidate.price_text || '가격 없음'],['광고한 날',displayDate(candidate.advertised_on)],['출처',candidate.source],['출처 번호',candidate.source_ref]]) {
      facts.append(make('dt',term),make('dd',value));
    }
    item.append(heading,facts);
    if (canSplit) {
      const split = make('button','따로 거래한 건이에요','admin-btn admin-btn--ghost deal-split');
      split.type = 'button';
      split.addEventListener('click',async () => {
        controls(true); message('후보를 따로 나누고 있어요.');
        try {
          await api.rpc('pf_admin_split_deal',{p_group_id:groupId,p_candidate_id:candidate.id});
          await load('후보를 다른 묶음으로 나눴어요.');
          focusStage();
        } catch { message('나눴는지 확인하지 못했어요. 목록을 새로 불러와 확인해 주세요.',true); }
        finally { controls(false); }
      });
      item.append(split);
    }
    return item;
  }

  function reviewForm(group) {
    const form = make('form','','deal-review-form');
    form.noValidate = true;
    const question = make('fieldset');
    question.append(make('legend','이 거래를 우리가 중개했나요?'));
    const choices = make('div','','deal-review-choices');
    for (const [value,label] of [['ours','우리가 중개했어요'],['not_ours','아니에요'],['later','잘 모르겠어요(나중에)']]) {
      const choice = make('label');
      const radio = make('input'); radio.type = 'radio'; radio.name = 'status'; radio.value = value; radio.required = true;
      choice.append(radio,make('span',label)); choices.append(choice);
    }
    question.append(choices);
    const details = make('div','','deal-ours-fields'); details.hidden = true;
    const monthLabel = make('label'); monthLabel.append(make('span','중개한 달'));
    const month = make('input'); month.type = 'month'; month.name = 'deal_month'; monthLabel.append(month);
    const home = labelledSelect('집 종류','home_type');
    home.select.append(option('','골라 주세요'),...HOME_TYPES.map(value => option(value)));
    const area = labelledSelect('면적대 (선택)','area_band');
    area.select.append(option('','고르지 않음'),...AREA_BANDS.map(value => option(value)));
    details.append(monthLabel,home.label,area.label);
    const save = make('button','확인 결과 저장','admin-primary deal-save'); save.type = 'submit';
    form.append(question,details,save);
    form.addEventListener('change',event => {
      if (event.target.name !== 'status') return;
      const ours = event.target.value === 'ours'; details.hidden = !ours; month.required = ours; home.select.required = ours;
    });
    form.addEventListener('submit',async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      if (values.status === 'later') {
        deferred.add(group.id);
        message('이 묶음은 이번 확인에서 뒤로 미뤘어요.');
        render();
        focusStage();
        return;
      }
      let args;
      try { args = judgeDealArgs(group.id,values.status,values); }
      catch (error) { message(error.message,true); return; }
      controls(true); message('확인 결과를 저장하고 있어요.');
      try {
        await api.rpc('pf_admin_judge_deal',args);
        lastJudged = group.id;
        await load('확인 결과를 저장했어요.');
        focusStage();
      } catch { message('저장됐는지 확인하지 못했어요. 목록을 새로 불러와 확인해 주세요.',true); }
      finally { controls(false); }
    });
    return form;
  }

  function render() {
    const options = dealFilterOptions(groups);
    fillFilter('dong',options.dongs,'모든 동'); fillFilter('year',options.years,'모든 연도'); fillFilter('dealType',options.dealTypes,'모든 거래');
    const overall = dealProgress(groups);
    progress.textContent = `전체 ${overall.total}건 중 ${overall.done}건 확인했어요. ${overall.total - overall.done}건 남았어요.`;
    progressBar.max = Math.max(overall.total,1); progressBar.value = overall.done;
    progressBar.setAttribute('aria-valuetext',`${overall.total}건 중 ${overall.done}건 확인`);
    onCount?.(overall.total - overall.done);
    const filtered = filterDealGroups(groups,currentFilters());
    const pending = filtered.filter(isOpen);
    const available = pending.filter(group => !deferred.has(group.id));
    stage.replaceChildren();
    undo.hidden = !lastJudged;
    const emptyState = (tag, value) => { const node = make(tag,value,'deal-empty'); node.tabIndex = -1; stage.append(node); return node; };
    if (!filtered.length) { emptyState('p','이 조건에 맞는 거래 묶음이 없어요.'); return; }
    if (!pending.length) { emptyState('p','이 조건에 맞는 거래를 모두 확인했어요.'); return; }
    if (!available.length) {
      const empty = emptyState('div','');
      empty.append(make('p','나중에 보기로 미룬 거래만 남았어요.'));
      const restart = make('button','미룬 거래 다시 보기','admin-btn admin-btn--ghost'); restart.type = 'button';
      restart.addEventListener('click',() => { deferred.clear(); render(); focusStage(); });
      empty.append(restart); return;
    }
    const group = available[0];
    const article = make('article','','deal-group');
    const top = make('div','','deal-group__top');
    top.append(make('p',`이 조건에 남은 묶음 ${pending.length}건`),make('span',`광고 ${group.candidates.length}건`));
    const first = group.candidates[0];
    const title = make('h2',`${first.dong} ${first.lot} ${first.deal_type}`); title.tabIndex = -1;
    article.append(top,title);
    const list = make('ul','','deal-candidates');
    group.candidates.forEach(candidate => list.append(candidateCard(candidate,group.id,group.candidates.length > 1)));
    article.append(list,reviewForm(group)); stage.append(article);
  }

  async function load(success = '') {
    if (loading) return loading;
    message(success || '거래 묶음을 불러오고 있어요.');
    loading = api.rpc('pf_admin_deal_groups').then(result => {
      groups = normalizeDealGroups(result ?? []); render(); message(success);
    }).catch(() => { stage.replaceChildren(make('p','거래 묶음을 불러오지 못했어요.','deal-empty')); message('잠시 뒤 다시 불러와 주세요.',true); })
      .finally(() => { loading = null; });
    return loading;
  }

  filterForm.addEventListener('change',render);
  filterForm.addEventListener('reset',() => requestAnimationFrame(render));
  undo.addEventListener('click',async () => {
    if (!lastJudged) return;
    controls(true); message('마지막 확인을 되돌리고 있어요.');
    try { await api.rpc('pf_admin_undo_deal',{p_group_id:lastJudged}); lastJudged = ''; await load('마지막 확인을 되돌렸어요.'); focusStage(); }
    catch { message('되돌렸는지 확인하지 못했어요. 목록을 새로 불러와 확인해 주세요.',true); }
    finally { controls(false); }
  });
  importForm?.addEventListener('submit',async event => {
    event.preventDefault();
    let rows;
    try { rows = sanitizeCandidateImport(importForm.elements.namedItem('rows').value); }
    catch (error) { message(error.message,true); return; }
    controls(true); message(`${rows.length}건을 가져오고 있어요.`);
    try {
      const {inserted,skipped} = await api.rpc('pf_admin_import_deal_candidates',{p_rows:rows});
      importForm.reset();
      await load(`${inserted}건을 가져왔어요.${skipped ? ` 이미 있는 ${skipped}건은 그대로 두었어요.` : ''}`);
    }
    catch { message('가져왔는지 확인하지 못했어요. 목록을 새로 불러와 확인해 주세요.',true); }
    finally { controls(false); }
  });

  return {activate() { active = true; return load(); }, deactivate() { active = false; }, refresh() { return active ? load() : undefined; }};
}
