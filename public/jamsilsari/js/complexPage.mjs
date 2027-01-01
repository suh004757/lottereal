import {$,el,link} from './shared.mjs';
import {complexHref,loadComplexes,matchComplex,money,typeKey} from './complexData.mjs';
import {browseRows,browseCard} from './browsePage.mjs';
import {filterRows} from './browseFilters.mjs';
import {STAMP_NOTE} from './legalListing.mjs';
import {complexShare,shareButton} from './publicShare.mjs';
import {SEEK_BUDGET,SEEK_MONTHLY} from './seekModel.mjs';
import {readManwon} from '../../js/utils/manwonInput.mjs';

export function conditionLink(values = {}) {
  const params = new URLSearchParams({from:'jamsilsari',...values});
  return link('원하는 조건 남기기',`seek.html?${params}`,'button');
}
export function paintTowns(complexes) {
  $('.town-list').replaceChildren(...complexes.map(c => {
    const area = c.areas.find(x => x.area === 84) ?? [...c.areas].sort((a,b) => (b.sale?.count ?? 0) - (a.sale?.count ?? 0) || (b.jeonse?.count ?? 0) - (a.jeonse?.count ?? 0))[0];
    const a = link(null,complexHref(c.slug));
    const stat = (name,item) => {
      const line = el('span',null,{class:'deal'});
      line.append(el('i',name),item?.median != null ? money(item.median) : item?.latest ? `최근 ${money(item.latest[3])}` : '자료 없음');
      return line;
    };
    a.append(el('strong',c.name),el('span',`${c.dong}${area ? ` · 전용 ${area.area}㎡` : ''}`),
      ...(area ? [stat('매매',area.sale),stat('전세',area.jeonse)] : []));
    const li = el('li');li.append(a);return li;
  }));
}
const homeCard = (area,kind) => {
  const li = el('li'), grid = el('table'), head = el('tr'), body = el('tbody'), top = el('thead');
  head.append(...['면적','월세','전세'].map(text => el('th',text,{scope:'col'})));top.append(head);
  for (const band of area.bands) {
    const row = el('tr'), size = el('th',band.label,{scope:'row'}), rent = el('td',band.wolse ? `월 ${money(band.wolse[1])}` : '—');
    if (kind === 'villa') size.append(el('small',band.hint.split('·')[0]));
    if (band.wolse) rent.append(el('small',`보증금 ${money(band.wolse[0])}`));
    row.append(size,rent,el('td',band.jeonse ? money(band.jeonse) : '—'));body.append(row);
  }
  grid.append(top,body);
  li.append(el('h3',area.dong),el('small',`전월세 ${area.count.toLocaleString('ko-KR')}건`),grid);
  if (kind === 'villa') li.append(link(`${area.dong} 빌라 거래 더 보기`,`../villas/${area.slug}.html`));
  return li;
};
export async function initHomeKinds(loadHomes = async () => {
  const response = await fetch(new URL('../data/homes.json',import.meta.url));
  if (!response.ok) throw new Error('Home price data unavailable');
  return response.json();
}) {
  const box = $('.home-kinds'), list = $('.town-list'), note = $('#towns-note');
  if (!box) return;
  let homes;
  try {homes = await loadHomes();} catch {return;} // The apartment list stays as it is.
  const apartments = [...list.children], aptNote = note.textContent;
  const notes = {
    apt:aptNote,
    villa:`${homes.asOf} 기준, 최근 ${homes.months}개월 전월세 중간값입니다. 보증금과 월세는 따로 계산했고, 면적은 전용면적입니다. 자료: ${homes.villa.source}`,
    house:`${homes.asOf} 기준, 최근 ${homes.months}개월 전월세 중간값입니다. 보증금과 월세는 따로 계산했고, 면적은 계약면적이라 빌라의 전용면적과 다릅니다. 자료: ${homes.house.source}`
  };
  for (const button of box.children) button.addEventListener('click',() => {
    const {kind} = button.dataset;
    for (const other of box.children) other.setAttribute('aria-pressed',String(other === button));
    note.textContent = notes[kind];
    list.classList.toggle('home-list',kind !== 'apt');
    list.replaceChildren(...(kind === 'apt' ? apartments : homes[kind].areas.map(area => homeCard(area,kind))));
  });
  box.hidden = false;
}
const monthLabel = ym => `${ym.slice(0,4)}년 ${+ym.slice(4)}월`;
const tradePrice = (value,key) => key === 'wolse' ? `보증금 ${money(value[0])} · 월 ${money(value[1])}` : money(value);
function table(caption,heads,rows,compact = false) {
  const wrapper = el('div',null,compact ? {class:'area-ledger'} : {class:'ledger-scroll',tabindex:'0',role:'region','aria-label':caption});
  const grid = el('table',null,{class:'price-ledger'}), head = el('thead'), body = el('tbody'), first = el('tr');
  first.append(...heads.map(text => el('th',text,{scope:'col'})));head.append(first);
  for (const values of rows) {
    const row = el('tr');
    row.append(...values.map((value,i) => {
      const cell = el(i ? 'td' : 'th',null,i ? {} : {scope:'row'});
      cell.append(...(Array.isArray(value) ? value : [value]));return cell;
    }));body.append(row);
  }
  grid.append(el('caption',caption),head,body);wrapper.append(grid);return wrapper;
}
function chart({area,monthly:months},kind) {
  const section = el('section',null,{class:'complex-section'});
  const label = `전용 ${area}㎡ 월별 ${kind} 흐름${kind === '전세' ? ' (신규 계약)' : ''}`;
  const heading = el('h2');
  heading.append(`전용 ${area}`,el('span','㎡',{class:'area-unit'}),label.slice(`전용 ${area}㎡`.length));
  section.append(heading,el('p','그 달에 신고된 거래의 중간값입니다. 거래가 3건 미만인 달은 선을 잇지 않습니다.',{class:'fine'}));
  const points = months.flatMap(([_,value,count],i) => value == null || count < 3 ? [] : [[i,value]]);
  if (points.length) {
    const ns = 'http://www.w3.org/2000/svg';
    const make = (tag,attrs) => {const node = document.createElementNS(ns,tag);for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);return node;};
    const max = Math.max(...points.map(p => p[1])), min = Math.min(...points.map(p => p[1]));
    const step = Math.max(1,10 ** Math.floor(Math.log10(Math.max(1,(max-min)/2))));
    const low = Math.max(0,Math.floor((min-1)/step)*step), high = Math.ceil((max+1)/step)*step;
    const xFor = i => months.length === 1 ? 50 : i * 100 / (months.length-1);
    const yFor = value => (high-value)*100/(high-low);
    const xy = points.map(([i,v]) => [xFor(i),yFor(v)]);
    const figure = el('div',null,{class:'trade-chart'}), axis = el('div',null,{class:'trade-axis','aria-hidden':'true'});
    const plot = el('div',null,{class:'trade-plot'}), monthsAxis = el('div',null,{class:'trade-months','aria-hidden':'true'});
    const svg = make('svg',{viewBox:'0 0 100 100',preserveAspectRatio:'none','aria-hidden':'true'});
    for (const value of [high, Math.round((low+high)/2), low]) {
      const y = yFor(value), tick = el('span',money(value));
      tick.style.top = `${y}%`;axis.append(tick);
      svg.append(make('line',{x1:0,x2:100,y1:y,y2:y,class:'chart-rule','vector-effect':'non-scaling-stroke'}));
    }
    const path = xy.map(([x,y],i) => `${i && points[i][0] === points[i-1][0] + 1 ? 'L' : 'M'}${x},${y}`).join(' ');
    svg.append(make('path',{d:path,fill:'none',stroke:'currentColor','stroke-width':2,'vector-effect':'non-scaling-stroke'}));
    plot.append(svg);
    const readout = el('span',null,{class:'chart-readout',hidden:'','aria-hidden':'true'});
    xy.forEach(([x,y],i) => {
      const [index,value] = points[i], label = `${monthLabel(months[index][0])} · ${money(value)}`;
      const point = el('button',null,{class:'trade-point',type:'button','aria-label':label});
      point.style.left = `${x}%`;point.style.top = `${y}%`;
      const show = () => {
        readout.textContent = label;readout.hidden = false;
        readout.style.left = `clamp(${readout.offsetWidth / 2}px, ${x}%, calc(100% - ${readout.offsetWidth / 2}px))`;
        readout.style.top = `${y}%`;
      };
      for (const event of ['pointerenter','focus','click']) point.addEventListener(event,show);
      point.addEventListener('blur',() => {readout.hidden = true;});
      point.addEventListener('pointerleave',() => {if (document.activeElement !== point) readout.hidden = true;});
      point.addEventListener('keydown',event => {if (event.key === 'Escape') readout.hidden = true;});
      plot.append(point);
    });
    for (let i = 0; i < months.length; i++) {
      if (i !== months.length-1 && (i % 2 || i === months.length-2)) continue;
      const tick = el('span',`${+months[i][0].slice(4)}월`);
      tick.style.left = `${xFor(i)}%`;
      tick.className = i === 0 && months.length > 1 ? 'first' : i === months.length-1 && months.length > 1 ? 'last' : '';
      monthsAxis.append(tick);
    }
    plot.append(readout);figure.append(axis,plot,monthsAxis);section.append(figure);
  } else section.append(el('p','중간값을 그릴 만큼 거래가 모이지 않았습니다.'));
  const details = el('details');
  details.append(el('summary','월별 거래 표 보기'),table(label,['월','중간값 또는 최근 거래','건수'],months.map(([ym,v,n,last]) => [monthLabel(ym),v != null ? money(v) : last ? `최근 ${money(last[3])}` : '—',`${n}건`])));
  section.append(details);return section;
}
export async function showComplex(repo,account) {
  const catalog = await loadComplexes(), {complexes} = catalog;
  const params = new URLSearchParams(location.search), c = complexes.find(x => x.slug === params.get('id'));
  if (!c) {$('#complex-detail').append(el('p','찾는 단지가 없습니다.'),link('전체 단지 보기','index.html#towns','button'));return;}
  $('#complex-title').textContent = c.name;
  $('#complex-meta').textContent = `${c.dong}${c.buildYear ? ` · ${c.buildYear}년 준공` : ''}`;
  $('#complex-meta').after(shareButton(complexShare(c,location.href)));
  const target = $('#complex-detail'), kinds = Object.keys(typeKey);
  const tabs = el('div',null,{class:'complex-tabs',role:'tablist','aria-label':'거래 유형'});
  const panel = el('section',null,{class:'complex-section',id:'area-prices',role:'tabpanel',tabindex:'0'});
  const active = el('section',null,{class:'complex-section'}), rowsBox = el('div'), note = el('p',STAMP_NOTE,{class:'stamp-note'});
  const status = el('p','매물을 불러오는 중입니다.',{role:'status'}), ask = el('div',null,{class:'ask-row'});
  const inquiry = el('section',null,{class:'complex-section inquiry-conditions'});
  const capLabel = el('label','예산 상한 (만원)'), cap = el('input',null,{type:'text',inputmode:'decimal',maxlength:'14'});capLabel.append(cap);
  const rentLabel = el('label','월세 상한 (만원)'), rent = el('input',null,{type:'text',inputmode:'decimal',maxlength:'14'});rentLabel.append(rent);
  inquiry.append(el('h2','찾는 조건을 알려주세요'),el('p','고른 조건을 집 구해요 화면에 미리 적어 드립니다. 바로 전송하지 않습니다.'),ask);
  active.append(el('h2','이 단지의 지금 매물'),note,status,rowsBox);
  const trend = el('div',null,{id:'complex-trend'});
  const allTrades = link('전체 실거래 보기',`../apartments/${c.slug}.html`,'button');
  const inquiryButton = conditionLink();inquiryButton.classList.add('primary');
  ask.append(capLabel,rentLabel,inquiryButton,allTrades);
  target.append(tabs,panel,trend,active,inquiry);
  let kind = kinds.includes(params.get('type')) ? params.get('type') : '매매', rows = null;
  const buttons = kinds.map((name,i) => {
    const b = el('button',name,{type:'button',id:`trade-tab-${i}`,role:'tab','aria-controls':panel.id});
    b.addEventListener('click',() => choose(name));
    b.addEventListener('keydown',event => {
      const next = {ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2}[event.key];
      if (next == null) return;event.preventDefault();choose(kinds[next]);buttons[next].focus();
    });return b;
  });
  tabs.append(...buttons);
  function inquiryLink() {
    const values = {complex:c.slug,type:kind};
    const budget = readManwon(cap.value,SEEK_BUDGET);
    const monthly = readManwon(rent.value,SEEK_MONTHLY);
    if (!budget.error) values.maxPrice = budget.value;
    if (kind === '월세' && !monthly.error) values.maxRent = monthly.value;
    inquiryButton.href = conditionLink(values).href;
  }
  function paintRows() {
    if (rows === null) return;
    const current = filterRows(rows,{type:kind},complexes);
    status.textContent = current.length ? `${current.length}건` : '지금 올라온 매물은 없습니다';
    inquiryButton.textContent = current.length ? '원하는 조건 남기기' : '나오면 연락 받기';
    if (current.length) {rowsBox.replaceChildren(...current.map(row => browseCard(row,account,'h3')));return;}
    rowsBox.replaceChildren(el('p',`${c.name} ${kind} 매물이 나오면 롯데부동산이 전화드려요. 가입하지 않아도 돼요.`));
  }
  function choose(name) {
    if (kind !== name) {cap.value = '';rent.value = '';}
    kind = name;const key = typeKey[kind];
    capLabel.firstChild.textContent = kind === '매매' ? '예산 상한 (만원)' : '보증금 상한 (만원)';
    rentLabel.hidden = kind !== '월세';
    buttons.forEach((b,i) => {b.setAttribute('aria-selected',String(kinds[i] === kind));b.tabIndex = kinds[i] === kind ? 0 : -1;});
    panel.setAttribute('aria-labelledby',buttons[kinds.indexOf(kind)].id);
    const parts = value => key === 'wolse' ? [`보증금 ${money(value[0])}`,`월 ${money(value[1])}`] : [tradePrice(value,key)];
    const lines = values => values.map(value => el('span',value,{class:'trade-number'}));
    const values = c.areas.flatMap(({area,[key]:s}) => !s ? [] : [[`${area}㎡`,s.median == null ? '—' : lines(parts(s.median)),
      [...lines(parts(key === 'wolse' ? s.latest.slice(3,5) : s.latest[3])),el('time',s.latest[0].replaceAll('-','.'),{datetime:s.latest[0]})],
      key === 'jeonse' ? lines([`신규 ${s.basisCount}건`,`전체 ${s.count}건`]) : `${s.count}건`]]);
    panel.replaceChildren(el('h2',`면적별 ${kind} 실거래`),el('p',`${catalog.asOf} 기준 · 최근 ${catalog.months}개월 · ${catalog.source}`,{class:'fine'}),
      el('p',kind === '전세' ? '중간값은 신규 계약 3건 이상일 때만 표시합니다. 최근 거래에는 갱신도 포함합니다.' : '같은 전용면적대의 신고 거래가 3건 미만이면 최근 거래만 표시합니다.',{class:'fine'}),
      values.length ? table('전용면적별 신고 거래',['전용면적','중간값','최근 거래','건수'],values,true) : el('p','이 거래 유형의 신고 자료가 없습니다.'));
    trend.replaceChildren(...(c.trends?.[key] ? [chart(c.trends[key],kind)] : []));
    inquiryLink();paintRows();
  }
  for (const field of [cap,rent]) field.addEventListener('input',inquiryLink);
  choose(kind);
  async function loadRows() {
    status.textContent = '매물을 불러오는 중입니다.';rowsBox.replaceChildren();
    try {rows = (await browseRows(repo)).active.filter(row => matchComplex(row,complexes)?.slug === c.slug);paintRows();}
    catch {status.textContent = '이 단지의 매물을 불러오지 못했습니다.';const retry = el('button','다시 시도',{type:'button'});retry.addEventListener('click',loadRows);rowsBox.append(retry);}
  }
  await loadRows();
}
