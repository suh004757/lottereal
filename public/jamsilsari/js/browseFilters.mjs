import {$,el,link} from './shared.mjs';
import {wonFromManwon} from './displayMoney.mjs';
import {TYPES,transactionType} from './platformListings.mjs';
import {SERVICE_DONGS} from './legalListing.mjs';
import {complexHref,factsOf,matchComplex,searchComplexes} from './complexData.mjs';

const amountKeys = ['minPrice','maxPrice','minRent','maxRent'];
const choices = {type:TYPES,district:SERVICE_DONGS,area:['small','medium','large'],rooms:['0','1','2','3','4+'],ready:['1'],sort:['price','area']};
export function readFilters(params, complexes) {
  const out = {};
  for (const [key,values] of Object.entries({...choices,complex:complexes.map(c => c.slug)})) {
    if (values.includes(params.get(key))) out[key] = params.get(key);
  }
  for (const key of amountKeys) {
    if (!out.type || (key.endsWith('Rent') && out.type !== '월세')) continue;
    if (/^\d{1,9}(\.\d{1,4})?$/.test(params.get(key) ?? '')) out[key] = String(Number(params.get(key)));
  }
  for (const [min,max] of [['minPrice','maxPrice'],['minRent','maxRent']]) {
    if (out[min] != null && out[max] != null && +out[min] > +out[max]) {delete out[min];delete out[max];}
  }
  return out;
}
const price = row => {const d = factsOf(row); const t = transactionType(row);return t === '월세' ? d.rent : t === '전세' ? d.deposit : d.price;};
export const confirmed = row => Date.parse(row.last_confirmed_at ?? row.status?.verifiedAt);
export function filterRows(rows, opts, complexes) {
  const inRange = (n,min,max) => (min == null && max == null) || (Number.isFinite(n) && (min == null || n >= +min) && (max == null || n <= +max));
  const result = rows.filter(row => {
    const d = factsOf(row), t = transactionType(row);
    const area = d.area < 60 ? 'small' : d.area < 85 ? 'medium' : Number.isFinite(d.area) ? 'large' : '';
    return (!opts.type || opts.type === t) && (!opts.complex || matchComplex(row,complexes)?.slug === opts.complex) &&
      (!opts.district || opts.district === row.dong) && (!opts.area || opts.area === area) &&
      (!opts.rooms || (opts.rooms === '4+' ? d.rooms >= 4 : d.rooms === +opts.rooms)) && (!opts.ready || d.move_in === '즉시') &&
      inRange(t === '월세' ? d.deposit : price(row),opts.minPrice,opts.maxPrice) && inRange(d.rent,opts.minRent,opts.maxRent);
  });
  const num = (value,fallback) => Number.isFinite(value) ? value : fallback;
  return result.sort((a,b) => (opts.sort === 'price' ? num(price(a),Infinity) - num(price(b),Infinity) :
    opts.sort === 'area' ? num(factsOf(b).area,-Infinity) - num(factsOf(a).area,-Infinity) : 0) || confirmed(b) - confirmed(a) || a.id.localeCompare(b.id));
}
export function initSearch(complexes) {
  const input = $('#complex-search'), list = $('#complex-suggestions'), status = $('#complex-search-status');
  let options = [], selected = -1;
  const close = () => {list.hidden = true; input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant');selected = -1;};
  const choose = index => {if (options[index]) location.href = complexHref(options[index].slug);};
  function paint() {
    close(); options = searchComplexes(complexes,input.value);
    status.textContent = input.value.trim() ? options.length ? `단지 ${options.length}곳` : '검색한 단지가 없습니다.' : '';
    list.replaceChildren(...options.map((c,i) => {
      const node = el('li',`${c.name} · ${c.dong}`,{id:`suggestion-${i}`,role:'option','aria-selected':'false'});
      node.addEventListener('mousedown',event => event.preventDefault());
      node.addEventListener('click',() => choose(i));return node;
    }));
    if (options.length) {list.hidden = false;input.setAttribute('aria-expanded','true');}
  }
  input.addEventListener('input',paint);
  input.addEventListener('focus',paint);
  input.addEventListener('blur',close);
  input.addEventListener('keydown',event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {if (!list.hidden) event.preventDefault();close();return;}
    if (event.key === 'Enter' && !list.hidden && (selected >= 0 || options.length === 1)) {event.preventDefault();choose(Math.max(0,selected));return;}
    if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
    if (list.hidden) paint();
    if (!options.length) return;
    event.preventDefault();
    selected = selected < 0 ? (event.key === 'ArrowUp' ? options.length - 1 : 0) : (selected + options.length + (event.key === 'ArrowUp' ? -1 : 1)) % options.length;
    [...list.children].forEach((option,i) => option.setAttribute('aria-selected',String(i === selected)));
    input.setAttribute('aria-activedescendant',list.children[selected].id);
    list.children[selected].scrollIntoView({block:'nearest'});
  });
}
export function bindFilters(complexes, render) {
  const form = $('#filters'), fields = $('#filter-fields'), dialog = $('#filter-sheet'), trigger = $('#open-conditions');
  const mobile = matchMedia('(max-width: 69rem)'), active = $('#applied-filters');
  const control = name => form.elements.namedItem(name);
  const type = control('type');
  const sheetType = $('#sheet-type');
  const amountStatus = new Map(amountKeys.map(key => {
    const input = control(key), status = el('span',null,{id:`${key}-help`,class:'fine amount-help','aria-live':'polite'});
    input.setAttribute('aria-describedby',status.id);input.after(status);
    return [key,status];
  }));
  for (const c of complexes) control('complex').append(el('option',c.name,{value:c.slug}));
  for (const dong of SERVICE_DONGS) control('district').append(el('option',dong,{value:dong}));
  const moveFields = () => {
    if (!mobile.matches && dialog.open) dialog.close();
    (mobile.matches ? $('#sheet-fields') : $('#wide-fields')).append(fields);
  };
  moveFields(); mobile.addEventListener('change',moveFields);
  const syncMoney = (kind = type.value) => {
    $('#price-min-label').textContent = kind === '월세' || kind === '전세' ? '보증금 최소' : '가격 최소';
    $('#price-max-label').textContent = kind === '월세' || kind === '전세' ? '보증금 최대' : '가격 최대';
    for (const key of amountKeys) {
      const rent = key.endsWith('Rent'), input = control(key);
      input.disabled = !kind || (rent && kind !== '월세');
      if (rent) input.closest('label').hidden = kind !== '월세';
      amountStatus.get(key).textContent = !kind ? '거래 유형을 먼저 고르세요' : input.value && input.validity.valid && !input.disabled ? wonFromManwon(Number(input.value)) : '';
    }
  };
  function syncControls(opts) {
    for (const key of [...Object.keys(choices),'complex',...amountKeys]) {
      if (key === 'ready') control(key).checked = Boolean(opts[key]);
      else control(key).value = opts[key] ?? '';
    }
    sheetType.value = type.value;
    syncMoney();
  }
  function paint(opts) {
    syncControls(opts);
    active.replaceChildren(...Object.entries(opts).filter(([key]) => key !== 'sort').map(([key,value]) => {
      const caption = key === 'area' ? control(key).selectedOptions[0].textContent : key === 'complex' ? complexes.find(c => c.slug === value).name :
        key === 'rooms' ? `방 ${value}개` : key === 'ready' ? '바로 입주' : amountKeys.includes(key) ? `${key.endsWith('Rent') ? '월세' : type.value === '월세' || type.value === '전세' ? '보증금' : '가격'} ${key.startsWith('min') ? '최소' : '최대'} ${value}만원` : value;
      const button = el('button',`${caption} 지우기`,{type:'button'});
      button.addEventListener('click',() => {delete opts[key];apply(readFilters(new URLSearchParams(opts),complexes));(active.querySelector('button') || trigger.offsetParent && trigger || control('complex')).focus();});
      return button;
    }));
    render(opts);
  }
  const fromURL = () => readFilters(new URLSearchParams(location.search),complexes);
  function apply(opts) {
    const query = new URLSearchParams(opts).toString();
    const search = query ? `?${query}` : '';
    if (search !== location.search) history.pushState(null,'',`${location.pathname}${search}${location.hash}`);
    paint(opts);
  }
  trigger.addEventListener('click',() => {syncControls(fromURL());$('#filter-error').textContent = '';dialog.showModal();});
  sheetType.addEventListener('change',() => {
    for (const key of amountKeys) control(key).value = '';
    syncMoney(sheetType.value);
  });
  for (const key of amountKeys) control(key).addEventListener('input',() => syncMoney(dialog.open ? sheetType.value : type.value));
  $('#close-conditions').addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => {if (mobile.matches) trigger.focus();});
  $('#clear-conditions').addEventListener('click',() => {const {sort} = fromURL();apply(sort ? {sort} : {});if (dialog.open) dialog.close();});
  type.forEach(radio => radio.addEventListener('change',() => {
    const opts = fromURL();for (const key of amountKeys) delete opts[key];
    delete opts.type;
    if (type.value) opts.type = type.value;
    apply(opts);
  }));
  control('sort').addEventListener('change',() => apply(readFilters(new URLSearchParams({...fromURL(),sort:control('sort').value}),complexes)));
  form.addEventListener('submit',event => {
    event.preventDefault();
    const params = new URLSearchParams(new FormData(form));
    if (dialog.open) params.set('type',sheetType.value);
    for (const [min,max] of [['minPrice','maxPrice'],['minRent','maxRent']]) {
      if (params.get(min) && params.get(max) && +params.get(min) > +params.get(max)) {
        $('#filter-error').textContent = '최소 금액이 최대 금액보다 큽니다.';control(min).focus();return;
      }
    }
    $('#filter-error').textContent = '';
    apply(readFilters(params,complexes));if (dialog.open) dialog.close();
  });
  window.addEventListener('popstate',() => {if (dialog.open) dialog.close();paint(fromURL());});
  paint(fromURL());
}
