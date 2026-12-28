import {brokeredHomeCard} from '../jamsilsari/js/brokeredHomes.mjs';

export const HOME_TYPES = ['아파트', '오피스텔', '빌라', '단독주택', '상가주택'];
export const AREA_BANDS = ['전용 40㎡ 미만', '전용 40~60㎡', '전용 60~85㎡', '전용 85㎡ 초과'];
const PAGE_SIZE = 50;
const changed = '다른 직원이 이 묶음을 바꿨습니다. 다시 확인해 주세요.';
const resultChanged = '다른 직원이 이 결과를 바꿨습니다. 다시 확인해 주세요.';
const errors = {LR692:'거래한 달은 이번 달보다 뒤일 수 없습니다.', LR693:'거래한 달은 이 묶음의 첫 광고가 올라온 달보다 앞일 수 없습니다.'};
const lotKey = value => (value ?? '').normalize('NFKC').replace(/\s/g,'');
const newestFirst = (a,b) => b.advertised_on.localeCompare(a.advertised_on) || a.id.localeCompare(b.id);

export function normalizeDealGroups(rows) {
  return rows.map(group => ({...group,candidates:[...group.candidates].sort(newestFirst)}))
    .filter(group => group.candidates.length)
    .sort((a,b) => b.candidates[0].advertised_on.localeCompare(a.candidates[0].advertised_on) || a.id.localeCompare(b.id));
}

export function filterDealGroups(groups,{dong,year,dealType,lot} = {}) {
  const query = lotKey(lot);
  return groups.filter(group => group.candidates.some(ad => (!dong || ad.dong === dong) &&
    (!year || ad.advertised_on.startsWith(year)) && (!dealType || ad.deal_type === dealType) &&
    (!query || lotKey(ad.lot).includes(query))));
}

export function judgeDealArgs(group,status,{deal_month,home_type,area_band,confirmSeparate} = {}) {
  return {p_group_id:group.id,p_status:status,p_candidate_ids:group.candidates.map(ad => ad.id),
    p_deal_month:status === 'ours' ? `${deal_month}-01` : null,
    p_home_type:status === 'ours' ? home_type : null,
    p_area_band:status === 'ours' ? area_band || null : null,
    ...(confirmSeparate ? {p_confirm_separate:true} : {})};
}

function seoulMonth(now) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).formatToParts(now);
  return ['year','month'].map(name => parts.find(p => p.type === name).value).join('-');
}

export function isPublicDeal(month,now = new Date()) {
  const [currentYear,currentMonth] = seoulMonth(now).split('-').map(Number);
  const [year, mon] = month.split('-').map(Number);
  const age = (currentYear - year) * 12 + currentMonth - mon;
  return age >= 0 && age < 36;
}

function el(tag,text,attrs = {}) {
  const node = document.createElement(tag);
  if (text !== null) node.textContent = text;
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}
function button(text,onClick,className = 'admin-btn') {
  const node = el('button',text,{type:'button',class:className});
  node.addEventListener('click',onClick);
  return node;
}
function options(select,values,placeholder) {
  select.replaceChildren(el('option',placeholder,{value:''}),...values.map(value => el('option',value,{value})));
}
function label(text,control) {
  const node = el('label',null);
  const caption = el('span',text,{id:`deal-label-${control.name}`});
  control.setAttribute('aria-labelledby',caption.id);
  node.append(caption,control);
  return node;
}

export function mountAdminDeals(root,api) {
  const find = selector => root.querySelector(selector);
  const filters = find('[data-deal-filters]'), stage = find('[data-deal-stage]');
  const count = find('[data-deal-count]'), status = find('[data-deal-status]'), more = find('[data-deal-more]');
  const views = [...root.querySelectorAll('[data-deal-view]')];
  let groups = [], view = 'waiting', limit = PAGE_SIZE, open = '', busy = false;
  const drafts = new Map();
  let chosenByAddress = new Map();
  const addressKey = ({dong,lot,deal_type}) => JSON.stringify([dong,lot,deal_type]);
  const msg = (text,failed = false) => { status.textContent = text; status.dataset.error = String(failed); };
  const disable = disabled => root.querySelectorAll('button,input,select').forEach(node => { node.disabled = disabled; });

  function inlineForm(group,trigger,matches) {
    const form = el('form',null,{class:'deal-inline',id:`deal-form-${group.id}`});
    const year = el('select',null,{name:'deal_year',required:''});
    const month = el('select',null,{name:'deal_month',required:''});
    const home = el('select',null,{name:'home_type',required:''});
    const area = el('select',null,{name:'area_band'});
    options(home,HOME_TYPES,'선택하세요'); options(area,AREA_BANDS,'선택하지 않음');
    const first = group.candidates.at(-1).advertised_on.slice(0,7), last = seoulMonth(new Date());
    const years = [];
    for (let y = Number(last.slice(0,4)); y >= Number(first.slice(0,4)); y--) years.push(String(y));
    options(year,first > last ? [] : years,'연도 선택');
    function fillMonths() {
      const prior = month.value;
      const months = Array.from({length:12},(_,i) => String(i+1).padStart(2,'0')).filter(m => {
        const value = `${year.value}-${m}`;
        return year.value && value >= first && value <= last;
      });
      options(month,months,'월 선택');
      for (const option of [...month.options].slice(1)) option.textContent = `${Number(option.value)}월`;
      month.value = months.includes(prior) ? prior : '';
    }
    const draft = drafts.get(group.id);
    year.value = years.includes(draft?.deal_year) ? draft.deal_year : '';
    fillMonths();
    if (draft) {
      if ([...month.options].some(o => o.value === draft.deal_month)) month.value = draft.deal_month;
      home.value = draft.home_type; area.value = draft.area_band;
    }
    year.addEventListener('change',fillMonths);
    form.addEventListener('change',() => drafts.set(group.id,Object.fromEntries(new FormData(form))));
    const fields = el('div',null,{class:'deal-fields'});
    fields.append(label('거래 연도',year),label('거래 월',month),label('집 종류',home),label('면적대 (선택)',area));
    const error = el('p','',{class:'deal-form-error',role:'alert',tabindex:'-1'});
    form.append(fields);
    if (group.candidates.length > 1) {
      const ads = el('ul',null,{class:'deal-ads','aria-label':'같은 거래로 보는 광고'});
      for (const ad of group.candidates) {
        const item = el('li',null);
        item.append(el('span',`${ad.advertised_on} 광고 / ${ad.price_text}`),button('따로 거래한 건이에요',() => mutate(
          'pf_admin_split_deal',{p_group_id:group.id,p_candidate_id:ad.id},'광고를 따로 나눴습니다.'),'admin-btn admin-btn--ghost'));
        ads.append(item);
      }
      form.append(el('p',`광고 ${group.candidates.length}건을 같은 거래로 봅니다`,{class:'deal-group-hint'}),ads);
    }
    const actions = el('div',null,{class:'deal-actions'});
    actions.append(el('button','저장',{type:'submit',class:'admin-primary'}),button('취소',() => {
      drafts.delete(group.id); open = ''; form.remove(); trigger.setAttribute('aria-expanded','false'); trigger.focus();
    }));
    form.append(error,actions);
    form.addEventListener('submit',event => {
      event.preventDefault();
      error.textContent = '';
      const values = Object.fromEntries(new FormData(form));
      const deal_month = `${values.deal_year}-${values.deal_month}`;
      const sameMonth = matches.some(other => other.deal_month.slice(0,7) === deal_month);
      if (sameMonth && !window.confirm('같은 주소와 거래월로 이미 고른 집이 있습니다. 별도 계약으로 저장하시겠습니까?')) return;
      void mutate('pf_admin_judge_deal',judgeDealArgs(group,'ours',{...values,deal_month,confirmSeparate:sameMonth}), '중개한 집으로 저장했습니다.',error);
    });
    return form;
  }

  function renderRow(group,query) {
    const ad = group.candidates.find(candidate => !query.year || candidate.advertised_on.startsWith(query.year)) ?? group.candidates[0];
    const item = el('li',null,{class:'deal-item'}), row = el('div',null,{class:'deal-row'});
    const address = el('strong',`${ad.dong} `);
    address.append(el('span',ad.lot,{class:'deal-lot'}));
    row.append(address,el('span',`${ad.deal_type} ${ad.price_text}`),
      el('time',`${ad.advertised_on} 광고`,{datetime:ad.advertised_on}));
    const actions = el('div',null,{class:'deal-actions'});
    row.append(actions);
    if (view === 'waiting') {
      const matches = chosenByAddress.get(addressKey(ad)) ?? [];
      const pick = button('우리가 중개했어요',() => {
        if (open === group.id) {
          open = ''; item.querySelector('form').remove(); pick.setAttribute('aria-expanded','false'); return;
        }
        stage.querySelector('form')?.remove();
        stage.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded','false');
        open = group.id;
        const form = inlineForm(group,pick,matches); item.append(form);
        pick.setAttribute('aria-expanded','true'); form.elements.deal_year.focus();
      },'admin-primary');
      pick.setAttribute('aria-expanded','false'); pick.setAttribute('aria-controls',`deal-form-${group.id}`);
      actions.append(pick,button('아니에요',() => {
        if (window.confirm(`${ad.dong} ${ad.lot} 광고 ${group.candidates.length}건을 중개하지 않은 거래로 저장하시겠습니까?`)) {
          void mutate('pf_admin_judge_deal',judgeDealArgs(group,'not_ours'),'중개하지 않은 거래로 저장했습니다.');
        }
      },'admin-btn admin-btn--ghost deal-secondary'));
      for (const target of matches) {
        const [y,m] = target.deal_month.split('-');
        const monthText = `${y}년 ${Number(m)}월 계약`;
        const hint = el('div',null,{class:'deal-match'});
        const description = `같은 주소에서 이미 고른 집이 있습니다: ${monthText} (${target.candidates[0].advertised_on} 광고, ${target.candidates[0].price_text})`;
        const link = button('같은 계약입니다',() => {
          if (!window.confirm(`${description}\n이 광고를 그 계약에 연결하시겠습니까?`)) return;
          void mutate('pf_admin_link_deal',{
            p_group_id:group.id,p_target_group_id:target.id,p_candidate_ids:group.candidates.map(candidate => candidate.id),
            p_target_reviewed_at:target.reviewed_at,
          },'기존 계약에 광고를 연결했습니다.');
        });
        const hintId = `deal-match-${group.id}-${target.id}`;
        link.setAttribute('aria-describedby',hintId);
        hint.append(el('span',description,{id:hintId}),link); row.append(hint);
      }
    } else actions.append(button('되돌리기',() => {
      if (window.confirm(`${ad.dong} ${ad.lot}의 확인 결과를 되돌리시겠습니까?`)) {
        void mutate('pf_admin_undo_deal',{p_group_id:group.id,p_reviewed_at:group.reviewed_at,p_candidate_ids:group.candidates.map(candidate => candidate.id)},'확인 결과를 되돌렸습니다.');
      }
    }));
    item.append(row);
    if (view === 'ours') {
      const preview = el('ul',null,{class:'deal-preview','aria-label':'손님 화면 미리 보기',role:'list'});
      preview.append(brokeredHomeCard({...group,dong:ad.dong,deal_type:ad.deal_type}));
      item.append(el('p',isPublicDeal(group.deal_month) ? '손님 화면 미리 보기' : '공개 기간 밖의 계약입니다. 손님 화면에는 보이지 않습니다.',{class:'deal-preview-label'}),preview);
    }
    return item;
  }

  function render(from = 0) {
    const query = Object.fromEntries(['dong','year','dealType','lot'].map(key => [key,filters.elements.namedItem(key).value]));
    const rows = filterDealGroups(groups.filter(group => group.status === view),query);
    if (!from) { stage.replaceChildren(); open = ''; }
    const items = rows.slice(from,limit).map(group => renderRow(group,query));
    stage.append(...items);
    if (!rows.length) stage.append(el('li','이 조건에 맞는 집이 없습니다.'));
    more.hidden = rows.length <= limit;
    if (from && items.length) { items[0].tabIndex = -1; items[0].focus(); }
  }

  async function load() {
    groups = normalizeDealGroups(await api.rpc('pf_admin_deal_groups'));
    chosenByAddress = new Map();
    for (const group of groups) {
      if (group.status !== 'waiting') drafts.delete(group.id);
      if (group.status !== 'ours') continue;
      const key = addressKey(group.candidates[0]);
      const matches = chosenByAddress.get(key) ?? [];
      matches.push(group); chosenByAddress.set(key,matches);
    }
    const ads = groups.flatMap(group => group.candidates);
    for (const [name,key,title] of [['dong','dong','모든 동'],['year','advertised_on','모든 연도'],['dealType','deal_type','모든 거래']]) {
      const input = filters.elements.namedItem(name), previous = input.value;
      const values = [...new Set(ads.map(ad => name === 'year' ? ad[key].slice(0,4) : ad[key]))].sort((a,b) => a.localeCompare(b,'ko'));
      if (name === 'year') values.reverse();
      options(input,values,title);
      if (values.includes(previous)) input.value = previous;
    }
    count.textContent = `고른 집 ${groups.filter(group => group.status === 'ours').length}건`;
    render();
  }

  async function mutate(name,args,success,inlineError) {
    if (busy) return;
    busy = true; disable(true); msg('확인 결과를 처리하고 있습니다.');
    try {
      await api.rpc(name,args);
      if (name === 'pf_admin_judge_deal' || name === 'pf_admin_link_deal') drafts.delete(args.p_group_id);
      await load(); msg(success); if (root.classList.contains('active')) status.focus();
    } catch (error) {
      if (['LR691','LR694','LR695'].includes(error.code)) {
        const warning = error.code === 'LR694' ? resultChanged : error.code === 'LR695' ?
          '같은 주소와 거래월로 이미 고른 집이 있습니다. 목록을 다시 확인해 주세요.' : changed;
        try { await load(); msg(warning,true); }
        catch { stage.replaceChildren(); more.hidden = true; msg(`${warning} 목록을 불러오지 못했습니다.`,true); }
        if (root.classList.contains('active')) status.focus();
      } else if (inlineError && errors[error.code]) {
        msg(''); inlineError.textContent = errors[error.code]; inlineError.focus();
      } else {
        msg('처리 결과를 확인하지 못했습니다. 목록을 다시 열어 확인해 주세요.',true);
        if (root.classList.contains('active')) status.focus();
      }
    } finally { busy = false; disable(false); }
  }

  views.forEach(tab => tab.addEventListener('click',() => {
    view = tab.dataset.dealView; limit = PAGE_SIZE;
    views.forEach(node => node.setAttribute('aria-pressed',String(node === tab)));
    msg(''); render();
  }));
  const filter = () => { limit = PAGE_SIZE; render(); };
  filters.addEventListener('submit',event => event.preventDefault());
  filters.addEventListener('change',event => { if (event.target.name !== 'lot') filter(); });
  filters.elements.lot.addEventListener('input',filter);
  filters.addEventListener('reset',() => requestAnimationFrame(filter));
  more.addEventListener('click',() => { const from = limit; limit += PAGE_SIZE; render(from); });
  return {async activate() {
    if (busy) return;
    busy = true; disable(true); msg('목록을 불러오고 있습니다.');
    try { await load(); msg(''); }
    catch { stage.replaceChildren(); more.hidden = true; msg('목록을 불러오지 못했습니다. 다시 열어 주세요.',true); }
    finally { busy = false; disable(false); }
  },deactivate() {}};
}
