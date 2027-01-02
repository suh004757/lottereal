import {BROKER_FEE, STAMP_NOTE, ownLegalFacts, tenantLabel} from './legalListing.mjs';
import {$,el,link,listingLink,unavailable,readIds,saveIds,setMessage} from './shared.mjs';
import {selectListings,completedListings,loadDetail,listingPrice,monthlyCosts,costNote,costManwon,transactionType,mapEnabled,isConfirmedListing} from './platformListings.mjs';
import {loadComplexes,factLine,matchComplex,complexHref} from './complexData.mjs';
import {askForm} from './askListing.mjs';
import {gallery,tradePanel,detailActions,onPhoneLayout,photoFirst,backToResults,previousComplex,rememberScroll} from './detailTools.mjs';
import {listingShare,shareButton} from './publicShare.mjs';
import {bindFilters,filterRows,initSearch,listingDate} from './browseFilters.mjs';
import {paintTowns,initHomeKinds,conditionLink} from './complexPage.mjs';
import {KAKAO_JS_KEY,MAP_CSP_APPROVED} from './config.mjs';
import {safeImageUrl} from '../../js/publicRenderSecurity.mjs';
import {TIERS} from './listingStatus.mjs';
import {sunPanel} from './sunHours.mjs';
import {listingNumberElement,listingNumberLabel} from '../../js/utils/listingNumber.mjs';
import {rangeIsOpen,weeksEnd,SHORTSTAY_LISTING_ID} from '../../js/utils/leaseQuote.mjs';
import {fromDayNumber,seoulToday,toDayNumber} from '../../js/utils/shortStayAvailability.mjs';
import {renderCalendarMonths} from '../../js/shortStayCalendarView.mjs';
import {closedPeriods,stayCost,stayMoveIn} from './shortStayDisplay.mjs';
import {memberPublicCard,memberPublicDetail,publicMemberRow} from './memberPublicPage.mjs';
import {fieldEvidenceBadge,separateVerifiedTotalFloors} from './officialListingEvidence.mjs';
const formatter = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric'});
const shortDate = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric'});
const regions = row => [row.district,row.dong].filter(Boolean).join(' ') || row.city || '';
const STAMP_LABEL = {site_visit:'방문 확인',owner_listed:'소유자 의뢰',tenant_listed:'임차인 의뢰',ad_unconfirmed:'재확인 필요'};
export const stampDate = iso => shortDate.formatToParts(new Date(iso)).filter(part => part.type === 'month' || part.type === 'day').map(part => part.value).join('.');
// The stamp is decorative; tags and the date line carry the same facts as text.
function stamp(status) {
  const ad = status.tier === 'ad_unconfirmed';
  const kind = ad ? `stamp ${status.needsReview ? 'ad-unconfirmed' : 'pen'}` : status.needsReview ? 'stamp old' : status.tier === 'site_visit' ? 'stamp' : 'stamp pen';
  const node = el('p',ad && !status.needsReview ? '광고 중' : STAMP_LABEL[status.tier] || '확인',{class:kind,'aria-hidden':'true'});
  node.append(el('b',`${status.tier === 'ad_unconfirmed' ? '올린 날 ' : ''}${stampDate(status.verifiedAt)}`));
  return node;
}
function tags(status, method) {
  const list = el('ul',null,{class:'tags'});
  list.append(el('li',status.tierLabel,{class:status.tier === 'ad_unconfirmed' && status.needsReview ? 'tag ad-unconfirmed' : 'tag'}));
  if (status.tier === 'tenant_listed') for (const label of tenantLabel(method) || []) list.append(el('li',label,{class:'tag'}));
  if (status.needsReview && status.tier !== 'ad_unconfirmed') list.append(el('li',status.label,{class:'tag warn'}));
  if (status.scopeLabel) list.append(el('li',status.scopeLabel,{class:status.scopeLabel === '중복 게재' ? 'tag warn' : 'tag only'}));
  return list;
}
function checkedAt(status) {
  const wrap = el('p',`${status.dateLabel} `,{class:status.tier === 'ad_unconfirmed' && status.needsReview ? 'checked ad-unconfirmed-date' : 'checked'});
  wrap.append(el('time',formatter.format(new Date(status.verifiedAt)),{datetime:status.verifiedAt}));
  if (status.tier !== 'ad_unconfirmed') wrap.append(`, ${status.ageDays === 0 ? '오늘' : `${status.ageDays}일 전`}`);
  return wrap;
}
export function favorite(row, account) {
  const button = el('button',null,{type:'button',class:'fav'});
  function paint() {
    const active = account ? account.ids.has(row.id) : readIds('favorites').includes(row.id);
    button.textContent = active ? '찜 해제' : '찜하기';
    button.setAttribute('aria-label',`${row.title || '매물'} ${button.textContent}`);
    button.setAttribute('aria-pressed',String(active));
  }
  paint();
  button.addEventListener('click',async () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    try {
      const ids = readIds('favorites');
      if (account) {
        button.setAttribute('aria-disabled','true');
        await account.toggle(row.id);
      } else if (!saveIds('favorites',ids.includes(row.id) ? ids.filter(id => id !== row.id) : [...ids,row.id])) {
        setMessage('이 브라우저에서는 찜을 저장할 수 없습니다.');
        return;
      }
      paint();
      const added = button.getAttribute('aria-pressed') === 'true';
      setMessage(added ? '찜에 담았어요.' : '찜에서 뺐어요.');
      const saved = new Set([...(account?.ids ?? []),...readIds('favorites')]);
      if (added && saved.size >= 2) $('#message')?.append(' ',link('비교해 보기','me.html#compare','compare-shortcut'));
      button.dispatchEvent(new Event('favorite-change',{bubbles:true}));
    } catch { setMessage('찜을 변경하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { button.removeAttribute('aria-disabled'); }
  });
  return button;
}
const imageUrls = row => (Array.isArray(row.images) ? row.images : []).map(safeImageUrl).filter(Boolean);
export function card(row, account, level = 'h2') {
  const wrap = el('article',null,{class:row.status?.tier === 'ad_unconfirmed' && row.status.needsReview ? 'card card-ad-unconfirmed' : 'card'});
  const photo = el('figure',null,{class:'card-photo'});
  const [url] = imageUrls(row);
  if (url) photo.append(el('img',null,{src:url,alt:'',loading:'lazy',decoding:'async',referrerpolicy:'no-referrer'}));
  else { photo.classList.add('none'); photo.append(el('span',row.dong || row.district || '사진 준비 중')); }
  const body = el('div',null,{class:'card-body'});
  const kind = el('p',null,{class:'card-kind'});
  kind.append(el('strong',transactionType(row) || '매물'),el('span',regions(row)));
  const heading = el(level);
  heading.append(link(row.title || '매물 상세',listingLink(row.id)));
  body.append(kind,heading,el('p',listingPrice(row),{class:'price'}));
  const number = listingNumberElement(row);
  if (number) body.append(number);
  const facts = factLine(row);
  if (facts.length) body.append(el('p',facts.join(row.status.tier === 'ad_unconfirmed' ? ', ' : ' · '),{class:'fine'}));
  body.append(checkedAt(row.status),tags(row.status,row.tenantMethod));
  const aside = el('div',null,{class:'card-aside'});
  aside.append(stamp(row.status),favorite(row,account));
  wrap.append(photo,body,aside);
  return wrap;
}
function noListings(filtered, opts) {
  const wrap = el('section',null,{class:filtered ? 'empty-ledger' : 'open-soon'});
  const text = el('div');
  const values = Object.fromEntries(['complex','type','area','minPrice','maxPrice','minRent','maxRent'].filter(key => opts[key] != null).map(key => [key,opts[key]]));
  if (opts.district) values.place = opts.district;
  if (opts.rooms) values.rooms = opts.rooms;
  if (filtered) {
    text.append(el('h2','조건에 맞는 매물이 없습니다'),el('p','거래 유형이나 가격 조건을 바꾸거나, 찾는 조건을 남겨 주세요.'));
    const contact = conditionLink(values);contact.classList.add('primary');
    text.append(contact);wrap.append(text);
    return wrap;
  }
  text.append(el('h2','아직 올라온 매물이 없습니다'),
    el('p','찾는 조건을 알려 주시면 맞는 매물이 나오는 대로 연락드려요.'));
  const actions = el('div',null,{class:'actions'});
  const contact = conditionLink(values);contact.classList.add('primary');
  actions.append(contact,link('집 내놓기','request.html','button'));
  wrap.append(text,actions);
  return wrap;
}
export async function browseRows(repo) {
  const {listings,verifications} = await repo.all();
  let members = [];
  try {if (repo.allMembers) members = (await repo.allMembers()).map(publicMemberRow).filter(Boolean);}
  catch { /* Member inventory does not take the main listing ledger down. */ }
  return {active:[...selectListings(listings,verifications),...members],verifications};
}
export const browseCard = (row,account,level) => row.legal ? memberPublicCard(row) : card(row,account,level);
export async function showIndex(repo, account) {
  const form = $('#filters'), results = $('#results');
  const catalog = await loadComplexes().catch(() => {
    $('#complex-search-status').textContent = '단지 자료를 불러오지 못했습니다.';
    const retry = el('button','단지 다시 불러오기',{type:'button'});
    retry.addEventListener('click',() => location.reload());$('#complex-search-status').after(retry);
    return {complexes:[]};
  });
  const {complexes} = catalog;
  if (complexes.length) paintTowns(complexes);
  void initHomeKinds();
  let active, current = [];
  const {active:rows,verifications} = await browseRows(repo);
  active = rows;
  initSearch(complexes,active);
  $('#complex-search').disabled = false;
  function render(opts) {
    current = filterRows(active,opts,complexes);
    results.replaceChildren(...(current.length ? current.map(row => browseCard(row,account)) : [noListings(Boolean(active.length),opts)]));
    $('#count').textContent = `${current.length}건`;
    // The empty result already offers the same invitation.
    $('#public-seeks .want-invite').hidden = !current.length;
    if (!$('#map').hidden) {
      $('#map').hidden = true;
      $('#map-button').setAttribute('aria-expanded','false');
      $('#map-button').textContent = '지도 보기';
    }
  }
  if (active.some(isConfirmedListing)) form.after(el('p',STAMP_NOTE,{class:'fine list-note stamp-note'}));
  if (active.some(row => row.status?.tier === 'ad_unconfirmed' && row.status.needsReview)) {
    const note = el('p',`‘${TIERS.ad_unconfirmed[0]}’는 광고를 올린 뒤 달라진 것이 있는지 다시 살펴본다는 뜻이에요. 시간이 지나면 가격이나 입주일이 바뀌거나 거래가 끝났을 수 있어서, 보러 가시기 전에 중개사가 한 번 더 확인해 드려요.`,{class:'fine list-note ad-unconfirmed-note'});
    onPhoneLayout(phone => (phone ? results : form).after(note));
  }
  const seal = $('#hero-seal');
  const confirmedRows = active.filter(isConfirmedListing);
  if (seal && confirmedRows.length) {
    const latest = Math.max(...confirmedRows.map(listingDate));
    seal.firstChild.textContent = '최근 확인';
    seal.querySelector('[data-latest]').textContent = stampDate(latest);
  }
  if (active.length) bindFilters(complexes,render,active);
  else {
    $('#listings').hidden = form.hidden = true;
    results.append(noListings(false,{}));
    $('.lake-hero').classList.add('compact');
    const jump = $('a[href="#listings"]');
    jump.textContent = '단지 시세 보기';jump.href = '#towns';
  }
  rememberScroll(results);
  const done = completedListings(verifications);
  if (active.length && done.length) {
    const section = $('#completed');
    section.append(el('h2','거래완료'),...done.map(row => link('거래완료',listingLink(row.id),'button badge complete')));
    section.hidden = false;
  }
  if (active.length && mapEnabled({key:KAKAO_JS_KEY,cspApproved:MAP_CSP_APPROVED})) {
    const {enableMap} = await import('./platformMap.mjs');
    enableMap(() => current.filter(row => !row.legal), KAKAO_JS_KEY);
  }
}
const locality = [
  [/잠실엘스|잠실 엘스|올림픽로 99(?:\D|$)/,'jamsil-els','잠실엘스'],
  [/리센츠|올림픽로 135(?:\D|$)/,'ricenz','리센츠'],
  [/트리지움|잠실로 62(?:\D|$)/,'trizium','트리지움'],
  [/레이크팰리스|잠실로 88(?:\D|$)/,'lake-palace','레이크팰리스'],
  [/잠실주공\s*5(?:단지)?/,'jamsil-jugong-5','잠실주공5단지'],
  [/헬리오시티|송파대로 345(?:\D|$)/,'helio-city','헬리오시티'],
];
function neighborhood(row) {
  // Do not infer a nearby complex from district alone.
  const match = locality.find(([pattern]) => pattern.test(`${row.title} ${row.address || ''}`));
  if (!match) return null;
  const section = el('section',null,{class:'panel'});
  section.append(el('h2','동네 자료'),link(`${match[2]} 실거래 요약`,`../apartments/${match[1]}.html`,'button'),
    link('잠실 아파트 관리비 비교','../reports/2026-10-11-jamsil-apartment-management-fee-comparison.html','button'));
  return section;
}
const APPLY_PAGES = {[SHORTSTAY_LISTING_ID]:'../songpa-short-term-rental.html'};
// Weekly homes: pick a move-in day and a number of weeks, see the cost, apply.
function stayPanel(row) {
  const d = row.legalDisplay, least = d.minimum_weeks;
  const panel = el('section',null,{class:'panel stay-panel',id:'stay-dates'});
  const list = el('dl');
  for (const [label,value] of [['1주 임대료',costManwon(d.weekly_rent)],['1주 관리비',costManwon(d.weekly_fee)],
    ['청소비',`${costManwon(d.cleaning_fee)} (한 번)`],['보증금',`${costManwon(d.deposit)} (돌려받아요)`]]) {
    const line = el('div'); line.append(el('dt',label),el('dd',value)); list.append(line);
  }
  if (!row.leasedPeriods) {
    panel.append(el('h2','비용'),list);
    return panel;
  }
  const today = seoulToday(), closed = closedPeriods(row,today), calendar = el('div',null,{class:'stay-calendar'}), result = el('p',null,{role:'status',class:'stay-result'});
  const choices = el('div',null,{class:'stay-weeks',role:'group','aria-label':'머물 기간'}), apply = link('이 날짜로 입주 신청','#','button primary');
  const inquiry = '#ask';
  let start = '', weeks = least;
  const buttons = [0,1,2,3].map(more => least + more).map(count => {
    const button = el('button',`${count}주`,{type:'button'});
    button.addEventListener('click',() => {weeks = count;update();});
    return button;
  });
  choices.append(...buttons);
  const day = value => formatter.format(new Date(`${value}T00:00:00+09:00`));
  function update() {
    const end = weeksEnd(start,weeks), days = end ? Array.from({length:weeks * 7},(_,i) => fromDayNumber(toDayNumber(start) + i)) : [];
    renderCalendarMonths(calendar,{periods:closed,today,months:3,onDayClick:pick,selected:days});
    buttons.forEach((button,i) => button.setAttribute('aria-pressed',String(least + i === weeks)));
    const open = end && rangeIsOpen(closed,start,end), cost = stayCost(d,weeks);
    apply.hidden = !open;
    // Only a home with its own page has the application form; others use the written inquiry.
    apply.href = APPLY_PAGES[row.id] ? `${APPLY_PAGES[row.id]}?start=${start}&weeks=${weeks}#apply` : inquiry;
    result.textContent = !start ? '달력에서 들어오는 날을 눌러 주세요.' : !open ? '이미 계약된 날짜가 들어 있어요. 다른 날을 누르거나 기간을 줄여 주세요.' :
      `${day(start)}부터 ${day(end)}까지 ${weeks}주예요. 임대료와 관리비 ${costManwon(cost.lease)}, 청소비 ${costManwon(cost.cleaning)}, 합해서 ${costManwon(cost.total)}이에요. 보증금과 공과금은 따로예요.`;
  }
  function pick(date) {
    start = date;update();
    calendar.querySelector(`[data-date="${date}"] button`)?.focus();
  }
  update();
  panel.append(el('h2','날짜 고르고 입주 신청'),el('p',stayMoveIn(row),{class:'stay-from'}),choices,calendar,result,apply,
    link('내 날짜로 되는지 문의하기',inquiry,'button'),
    el('p','신청은 1주 단위로 받아요. 10일처럼 다른 기간이거나 날짜를 아직 못 정했어도 문의해 주세요.',{class:'fine'}),list);
  return panel;
}
function costsPanel(row) {
  const type = transactionType(row);
  if (type === '단기임대') return stayPanel(row);
  if (type !== '월세') return null;
  const panel = el('section',null,{class:'panel'});
  panel.append(el('h2','매달 내는 돈'));
  const costs = monthlyCosts(row);
  const list = el('dl');
  for (const [label,value] of [['월세',costs.rent],['관리비',costs.maintenance],['기타 고정비',costs.fixed],
    [costs.monthly === null ? '확인된 금액' : '합계',costs.known]]) {
    const line = el('div');
    line.append(el('dt',label),el('dd',costManwon(value)));
    list.append(line);
  }
  panel.append(list);
  if (costs.missing.length) panel.append(el('p',costNote(costs.missing),{class:'fine'}));
  panel.append(el('p','돌려받는 보증금은 비용에 넣지 않아요.',{class:'fine'}));
  return panel;
}
// A shared link opens one home; give the visitor somewhere to go next.
function otherHomes(row) {
  const type = transactionType(row), nav = el('nav',null,{class:'actions other-homes','aria-label':'다른 매물'});
  const list = values => `index.html?${new URLSearchParams(values)}#listings`;
  if (type) nav.append(link(`다른 ${type} 보기`,list({type}),'button'));
  if (row.dong) nav.append(link(`${row.dong} 매물 보기`,list({district:row.dong}),'button'));
  return nav;
}
export async function showDetail(repo,account,visitEnabled = async () => false,readSun = async () => null,readScene = null,askClient = null) {
  const target = $('#detail');
  backToResults();
  const catalog = await loadComplexes().catch(() => null);
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const complexes = catalog?.complexes ?? [];
  function showRemoved(row) {
    $('h1').textContent = '거래가 끝났거나 내려간 매물입니다';
    const c = (row && matchComplex(row,complexes)) || complexes.find(item => item.slug === params.get('complex')) || previousComplex(complexes);
    target.append(el('p','다른 매물이나 단지 실거래를 살펴보세요.'),c ? link('같은 동네 매물 보기',complexHref(c.slug),'button') : link('지금 볼 수 있는 매물 보기','index.html#listings','button'));
  }
  if (params.get('source') === 'member') {
    const member = publicMemberRow(await repo.fetchMember?.(id));
    if (!member) {showRemoved();return;}
    saveIds('recent',[id,...readIds('recent').filter(x => x !== id)].slice(0,20));
    $('h1').textContent = member.title;
    memberPublicDetail(target,member,repo.reportMember,{favorite:favorite(member,null),comparison:tradePanel(member,catalog,transactionType(member)),complex:matchComplex(member,complexes)?.slug});
    return;
  }
  const row = await loadDetail(repo,id);
  if (!row || row.unavailable || row.status?.completed) {
    showRemoved(row);
    return;
  }
  const display = ownLegalFacts(row.legalDisplay,transactionType(row))?.map(([label,value]) =>
    [label,label === '입주가능일' && row.leasedPeriods ? stayMoveIn(row) : value]);
  const office = $('.disclosure');
  const phone = office && $('a[href^="tel:"]',office);
  if (!display || !office || office.children.length !== 5 || !phone || !/^tel:[0-9]{9,12}$/.test(phone.getAttribute('href')) || (row.status.tier === 'tenant_listed' && !tenantLabel(row.tenantMethod))) { target.append(unavailable()); return; }
  saveIds('recent',[id,...readIds('recent').filter(x => x !== id)].slice(0,20));
  $('h1').textContent = row.title || '매물 상세';
  const top = el('div',null,{class:'detail-top'}), facts = el('div');
  const kind = el('p',null,{class:'card-kind'});
  kind.append(el('strong',transactionType(row) || '매물'),el('span',regions(row)));
  const share = listingShare({id,complex:matchComplex(row,complexes)?.slug,type:transactionType(row),price:listingPrice(row),
    dong:row.dong,area:row.legalDisplay.area,images:row.images,confirmed:row.status.verifiedAt,
    dateLabel:row.status.tier === 'ad_unconfirmed' ? '올린 날' : '확인일'},location.href);
  const price = el('p',listingPrice(row),{class:'price'});
  const details = el('p',factLine(row).join(row.status.tier === 'ad_unconfirmed' ? ', ' : ' · '));
  const date = checkedAt(row.status);
  facts.append(kind,price,details,date);
  const number = listingNumberElement(row,true);
  if (number) facts.querySelector('.price').after(number);
  if (row.status.tier !== 'ad_unconfirmed') facts.append(el('p',STAMP_NOTE,{class:'stamp-note'}));
  const sharing = shareButton(share);
  facts.append(tags(row.status,row.tenantMethod));
  // Say what the label means right where it is shown.
  if (row.status.tier === 'ad_unconfirmed') facts.append(el('p',row.status.explanation,{class:'stamp-note'}));
  facts.append(sharing);
  top.append(facts,stamp(row.status));
  target.append(top);
  const layout = el('div',null,{class:'detail-layout'}), media = el('div'), aside = el('aside',null,{'aria-label':'문의와 비용'});
  const photo = gallery(row.images);
  const info = el('section',null,{class:'legal-info'}), ledger = el('dl');
  for (const [label,value] of separateVerifiedTotalFloors(display,row.officialFieldEvidence,row.legalDisplay,row.status,row.importedFieldProvenance)) {
    const line = el('div');
    const detail = el('dd',value);
    const evidence = fieldEvidenceBadge(label,row.officialFieldEvidence,row.legalDisplay,row.status,el,row.importedFieldProvenance);
    if (evidence) detail.append(evidence);
    line.append(el('dt',label),detail); ledger.append(line);
  }
  info.append(el('h2','매물 정보'),ledger);
  if (row.intro) {
    const intro = el('section',null,{class:'listing-intro'});
    intro.append(el('h2','집 소개'),el('p',row.intro)); media.append(intro);
  }
  media.append(info);
  const contact = el('section',null,{class:'panel contact-slip'});
  const fav = favorite(row,account);
  const actions = detailActions(phone.getAttribute('href'),fav);
  // Outside the actions, which become a two-button bar on phones.
  const written = askClient ? [askForm({id:row.id,number:row.listing_number,title:[row.dong,transactionType(row),listingPrice(row)].filter(Boolean).join(' ')},askClient)] : [];
  const contactTitle = el('h2','이 매물 문의');
  contact.append(contactTitle);
  if (row.status.tier !== 'ad_unconfirmed') contact.append(el('p',row.status.explanation));
  if (row.status.notice) contact.append(el('p',row.status.notice));
  const officeText = el('div',null,{class:'contact-disclosure'});
  for (const line of office.children) officeText.append(el('p',line.textContent));
  contact.append(actions,...written,el('p',BROKER_FEE,{class:'fine'}),officeText); aside.append(contact);
  const type = transactionType(row);
  if (['매매','전세'].includes(type)) contact.append(link('중개보수 계산기','../brokerage-fee-calculator.html','button'));
  for (const panel of [tradePanel(row,catalog,type),costsPanel(row),neighborhood(row)]) if (panel) aside.append(panel);
  media.append($('#map-button'),$('#map'));
  layout.append(media,aside); target.append(layout,otherHomes(row));
  photoFirst({top,media,photo,sharing,fav,actions,placeSummary:phone => {
    if (phone) {
      kind.before(price);
      if (number) details.after(number);
      if (row.status.tier === 'ad_unconfirmed') facts.append(date);
    } else {
      kind.after(price);
      if (number) price.after(number);
      details.after(date);
    }
  }});
  void readSun(id).then(value => {const panel = sunPanel(value,readScene && (() => readScene(id))); if (panel) info.after(panel);}).catch(() => {});
  void visitEnabled().then(enabled => {
    if (enabled !== true) return;
    const call = actions.querySelector('a');
    call.classList.remove('primary');
    actions.classList.add('visit-detail-actions');
    actions.prepend($('#stay-dates .stay-calendar') ? link('입주 신청','#stay-dates','button primary') :
      link('이 집 보고 싶어요',`visit.html?id=${encodeURIComponent(id)}`,'button primary'));
    contactTitle.after(actions);
    sharing.classList.add('visit-share-control');
    if (fav.parentNode === actions) actions.append(fav);
  });
  if (mapEnabled({key:KAKAO_JS_KEY,cspApproved:MAP_CSP_APPROVED})) {
    const {enableMap} = await import('./platformMap.mjs');
    enableMap(() => [row],KAKAO_JS_KEY);
  }
}
