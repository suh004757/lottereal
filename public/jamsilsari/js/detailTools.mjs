import {$,el,link} from './shared.mjs';
import {complexHref,factsOf,matchComplex,money,typeKey} from './complexData.mjs';
import {safeImageUrl} from '../../js/publicRenderSecurity.mjs';

export function gallery(images) {
  const urls = (Array.isArray(images) ? images : []).map(safeImageUrl).filter(Boolean);
  if (!urls.length) return el('p','등록된 사진이 없습니다.',{class:'fine photo-missing'});
  const section = el('section',null,{class:'gallery','aria-label':'매물 사진'});
  const thumb = el('button',null,{type:'button',class:'photo-open'});
  const image = el('img',null,{referrerpolicy:'no-referrer'});thumb.append(image);
  const controls = el('div',null,{class:'gallery-controls'});
  const prev = el('button','이전 사진',{type:'button'}), next = el('button','다음 사진',{type:'button'});
  const count = el('span',null,{class:'gallery-count',role:'status'});
  const fullCount = el('span',null,{class:'gallery-count-full'}), compactCount = el('span',null,{class:'gallery-count-compact'});
  count.append(fullCount,compactCount);
  const dialog = el('dialog',null,{class:'lightbox','aria-label':'매물 사진 크게 보기'});
  const close = el('button','닫기',{type:'button',autofocus:''});
  const big = el('img',null,{referrerpolicy:'no-referrer'});
  dialog.append(close,big);controls.append(prev,count,next);section.append(thumb,controls,dialog);
  prev.hidden = next.hidden = urls.length < 2;
  if (urls.length < 2) controls.classList.add('single-photo');
  let index = 0, startX = null, skip = false;
  function draw() {
    const label = `매물 사진 ${index + 1}`;
    image.src = urls[index];image.alt = label;
    fullCount.textContent = `${urls.length}장 중 ${index + 1}번째`;
    compactCount.textContent = `${index + 1}/${urls.length}`;
    thumb.setAttribute('aria-label',`${label} 크게 보기`);
    if (dialog.open) {big.src = urls[index];big.alt = label;}
  }
  const move = by => {index = (index + by + urls.length) % urls.length;draw();};
  prev.addEventListener('click',() => move(-1));next.addEventListener('click',() => move(1));
  section.addEventListener('keydown',e => {if (['ArrowRight','ArrowLeft'].includes(e.key)) {e.preventDefault();move(e.key === 'ArrowRight' ? 1 : -1);}});
  thumb.addEventListener('touchstart',e => {startX = e.changedTouches[0].clientX;skip = false;},{passive:true});
  thumb.addEventListener('touchend',e => {if (startX != null && Math.abs(startX - e.changedTouches[0].clientX) > 40) {move(startX > e.changedTouches[0].clientX ? 1 : -1);skip = true;}startX = null;},{passive:true});
  thumb.addEventListener('click',event => {
    const swiped = skip; skip = false;
    if (swiped && event.detail > 0) return;
    dialog.showModal();draw();
  });
  close.addEventListener('click',() => dialog.close());dialog.addEventListener('close',() => thumb.focus());
  draw();return section;
}
export function compareTrade(row,catalog,type) {
  const d = factsOf(row), key = typeKey[type], c = catalog && matchComplex(row,catalog.complexes);
  if (!c || !key || !Number.isFinite(d.area) || catalog.months !== 13) return null;
  const candidates = c.areas.filter(x => Math.abs(x.area - d.area) <= 3 && x[key]).sort((a,b) => Math.abs(a.area-d.area)-Math.abs(b.area-d.area));
  const bucket = candidates[0];
  const mid = bucket?.[key].median;
  if (mid == null || candidates[1] && Math.abs(candidates[1].area-d.area) === Math.abs(bucket.area-d.area)) return null;
  return {complex:c,area:bucket.area,median:mid,basis:bucket[key].basis,asOf:catalog.asOf};
}
const delta = n => n > 0 ? `+${money(n)}` : money(n);
export function tradePanel(row,catalog,type) {
  const compare = compareTrade(row,catalog,type);
  if (!compare) return null;
  const {complex,area,median,basis,asOf} = compare, d = factsOf(row);
  const p = type === '매매' ? d.price : d.deposit;
  if (!Number.isFinite(p) || type === '월세' && !Number.isFinite(d.rent)) return null;
  const text = type === '월세' ? `보증금 ${money(median[0])} (차이 ${delta(p-median[0])}) · 월세 ${money(median[1])} (차이 ${delta(d.rent-median[1])})`
    : `${money(median)} · 표시 가격과 차이 ${delta(p-median)}`;
  const section = el('section',null,{class:'panel'});
  section.append(el('h2','실거래와 비교'),el('p',`${complex.name} 전용 ${area}㎡ · 최근 13개월 ${type} 중간값${basis === '신규' ? ' (신규 계약)' : ''}`),
    el('p',text),el('p',`${asOf} 기준. 층·향·수리 상태에 따라 다릅니다.`,{class:'fine'}),link('단지 시세 보기',complexHref(complex.slug),'button'));
  return section;
}
export function detailActions(phone,favorite) {
  const actions = el('div',null,{class:'actions detail-actions'});
  actions.append(favorite,link('전화 문의',phone,'button primary'));
  document.body.classList.add('has-detail-actions');return actions;
}
export function onPhoneLayout(place) {
  const phone = matchMedia('(width < 44rem)');
  phone.addEventListener('change',event => place(event.matches));
  place(phone.matches);
}

// Move the same nodes so visual, reading and tab orders stay in sync.
export function photoFirst({top,media,photo,sharing,fav,actions,placeSummary}) {
  const back = $('.page-intro .back');
  const quick = el('div',null,{class:'detail-quick'});
  const shareSlot = document.createComment('desktop share');
  sharing.before(shareSlot);
  back.before(quick);
  quick.append(back);
  $('#detail').classList.add('photo-first');
  onPhoneLayout(phone => {
    if (phone) {
      quick.append(sharing,fav);
      top.before(photo);
    } else {
      shareSlot.after(sharing);
      if (actions.classList.contains('visit-detail-actions')) actions.append(fav);
      else actions.prepend(fav);
      media.prepend(photo);
    }
    placeSummary(phone);
  });
}
export function backToResults() {
  const a = $('.page-intro .back');
  try {
    const url = new URL(document.referrer);
    if (url.origin !== location.origin || !/\/jamsilsari\/(?:index\.html|complex\.html|me\.html)?$/.test(url.pathname)) return;
    a.href = `${url.pathname}${url.search}${url.hash}`;
    a.textContent = url.pathname.endsWith('complex.html') ? '단지 화면으로' : url.pathname.endsWith('me.html') ? '찜한 매물로' : '매물 목록으로';
    a.addEventListener('click',event => {if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && history.length > 1) {event.preventDefault();history.back();}});
  } catch { /* Direct visits use the normal listing link. */ }
}
export function previousComplex(complexes) {
  try {
    const url = new URL(document.referrer);
    if (url.origin !== location.origin) return null;
    const slug = url.pathname.endsWith('/jamsilsari/complex.html') ? url.searchParams.get('id') :
      /\/jamsilsari\/(?:index\.html)?$/.test(url.pathname) ? url.searchParams.get('complex') : null;
    return complexes.find(c => c.slug === slug) ?? null;
  } catch {return null;}
}
export function rememberScroll(target) {
  const key = `jamsilsari:scroll:${location.pathname}${location.search}`;
  target.addEventListener('click',e => {
    if (!e.target.closest('a[href^="listing.html?"]')) return;
    try {sessionStorage.setItem(key,String(scrollY));} catch { /* Browser history remains available. */ }
  });
  try {
    const old = sessionStorage.getItem(key);
    if (old != null && performance.getEntriesByType('navigation')[0]?.type === 'back_forward') requestAnimationFrame(() => scrollTo(0,+old));
    sessionStorage.removeItem(key);
  } catch { /* Storage can be unavailable. */ }
}
