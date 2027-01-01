import {$,el,link,listingLink} from './shared.mjs';
import {listingNumberKey,listingNumberLabel,matchesListingNumber} from '../../js/utils/listingNumber.mjs';
import {wonFromManwon} from './displayMoney.mjs';
import {TYPES,transactionType} from './platformListings.mjs';
import {SERVICE_DONGS} from './legalListing.mjs';
import {complexHref,factsOf,matchComplex,searchComplexes} from './complexData.mjs';
import {readManwon,moneyError,MONEY_MAX} from '../../js/utils/manwonInput.mjs';

const amountKeys = ['minPrice','maxPrice','minRent','maxRent'];
const moneyRules = key => ({max:key.endsWith('Rent') ? MONEY_MAX.monthly : MONEY_MAX.budget});
const priceKind = kind => ['전세','월세'].includes(kind) ? '보증금' : kind || '';
const changedAmount = (key,before,after) => key.endsWith('Rent') ? (before === '월세') !== (after === '월세') : priceKind(before) !== priceKind(after);
const choices = {type:TYPES,area:['small','medium','large'],rooms:['0','1','2','3','4+'],ready:['1'],sort:['price','area']};
export function readFilters(params, complexes, dongs = SERVICE_DONGS) {
  const out = {};
  for (const [key,values] of Object.entries({...choices,district:dongs,complex:complexes.map(c => c.slug)})) {
    if (values.includes(params.get(key))) out[key] = params.get(key);
  }
  for (const key of amountKeys) {
    if (!out.type || (key.endsWith('Rent') && out.type !== '월세')) continue;
    const result = readManwon(params.get(key),moneyRules(key));
    if (!result.error) out[key] = result.value.toString();
  }
  for (const [min,max] of [['minPrice','maxPrice'],['minRent','maxRent']]) {
    if (out[min] != null && out[max] != null && +out[min] > +out[max]) {delete out[min];delete out[max];}
  }
  return out;
}
const price = (row,type) => {const d = factsOf(row); const t = transactionType(row);return t === '단기임대' ? (type === t ? d.weekly_rent : null) : t === '월세' ? d.rent : t === '전세' ? d.deposit : d.price;};
export const listingDate = row => Date.parse(row.last_confirmed_at ?? row.status?.verifiedAt);
export const confirmed = listingDate;
export function filterRows(rows, opts, complexes) {
  const inRange = (n,min,max) => (min == null && max == null) || (Number.isFinite(n) && (min == null || n >= +min) && (max == null || n <= +max));
  const result = rows.filter(row => {
    const d = factsOf(row), t = transactionType(row);
    const area = d.area < 60 ? 'small' : d.area < 85 ? 'medium' : Number.isFinite(d.area) ? 'large' : '';
    return (!opts.type || opts.type === t) && (!opts.complex || matchComplex(row,complexes)?.slug === opts.complex) &&
      (!opts.district || opts.district === row.dong) && (!opts.area || opts.area === area) &&
      (!opts.rooms || (opts.rooms === '4+' ? d.rooms >= 4 : d.rooms === +opts.rooms)) && (!opts.ready || d.move_in === '즉시') &&
      inRange(t === '월세' ? d.deposit : price(row,opts.type),opts.minPrice,opts.maxPrice) &&
      (t === '월세' ? inRange(d.rent,opts.minRent,opts.maxRent) : opts.minRent == null && opts.maxRent == null);
  });
  const num = (value,fallback) => Number.isFinite(value) ? value : fallback;
  return result.sort((a,b) => (opts.sort === 'price' ? num(price(a,opts.type),Infinity) - num(price(b,opts.type),Infinity) :
    opts.sort === 'area' ? num(factsOf(b).area,-Infinity) - num(factsOf(a).area,-Infinity) : 0) || confirmed(b) - confirmed(a) || a.id.localeCompare(b.id));
}
export function initSearch(complexes, rows = []) {
  const input = $('#complex-search'), list = $('#complex-suggestions'), status = $('#complex-search-status');
  let options = [], selected = -1;
  const close = () => {list.hidden = true; input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant');selected = -1;};
  const choose = index => {if (options[index]) location.href = options[index].href;};
  function paint() {
    close();
    const matches = rows.filter(row => matchesListingNumber(row,input.value));
    const places = matches.length ? [] : searchComplexes(complexes,input.value);
    const byNumber = Boolean(matches.length || (!places.length && listingNumberKey(input.value)));
    options = byNumber ? matches.map(row => ({text:listingNumberLabel(row),href:listingLink(row.id)})) :
      places.map(c => ({text:`${c.name} · ${c.dong}`,href:complexHref(c.slug)}));
    status.textContent = input.value.trim() ? byNumber ? `찾은 매물 ${options.length}건` : options.length ? `단지 ${options.length}곳` : '검색한 단지가 없습니다.' : '';
    list.replaceChildren(...options.map((c,i) => {
      const node = el('li',c.text,{id:`suggestion-${i}`,role:'option','aria-selected':'false'});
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
export function bindFilters(complexes, render, rows = []) {
  // Listings may come from anywhere, so their own 동 join the usual list.
  const dongs = [...new Set([...SERVICE_DONGS,...rows.map(row => row.dong).filter(Boolean)])];
  const form = $('#filters'), fields = $('#filter-fields'), dialog = $('#filter-sheet'), trigger = $('#open-conditions');
  const mobile = matchMedia('(width < 1104px)'), active = $('#applied-filters');
  const error = $('#filter-error'), clear = $('#clear-conditions'), sheetClear = $('#sheet-clear');
  const control = name => form.elements.namedItem(name);
  const type = control('type');
  const sheetType = $('#sheet-type');
  const ready = $('#ready-toggle');
  const amountStatus = new Map(amountKeys.map(key => {
    const input = control(key), status = el('span',null,{id:`${key}-help`,class:'fine amount-help','aria-live':'polite'});
    input.setAttribute('aria-describedby',`${status.id} ${key.endsWith('Rent') ? 'rent' : 'price'}-example filter-error`);input.after(status);
    return [key,status];
  }));
  for (const c of complexes) control('complex').append(el('option',c.name,{value:c.slug}));
  for (const dong of dongs) control('district').append(el('option',dong,{value:dong}));
  const moveFields = () => {
    if (!mobile.matches && dialog.open) dialog.close();
    (mobile.matches ? $('#sheet-fields') : $('#wide-fields')).append(fields);
    control(mobile.matches ? 'district' : 'area').closest('label').after(control('rooms').closest('label'));
    if (mobile.matches) $('.more-filters',fields).append(ready);
    else $('.sort',form).before(ready);
    syncControls(fromURL());
  };

  const priceLabelOf = kind => kind === '단기임대' ? '주 임대료' : kind === '월세' || kind === '전세' ? '보증금' : '가격';
  const syncMoney = (kind = type.value) => {
    const priceLabel = priceLabelOf(kind);
    $('#price-label').textContent = `${priceLabel}(만원)`;
    $('#price-range').hidden = !kind && !mobile.matches;
    $('#rent-range').hidden = kind !== '월세';
    for (const key of amountKeys) {
      const rent = key.endsWith('Rent'), input = control(key);
      input.disabled = !kind || (rent && kind !== '월세');
      input.setAttribute('aria-label',`${key.startsWith('min') ? '최소' : '최대'} ${rent ? '월세' : priceLabel}(만원)`);
      amountStatus.get(key).textContent = !kind ? (key === 'minPrice' ? '거래 유형을 먼저 골라 주세요' : '') : input.disabled ? '' : readManwon(input.value,moneyRules(key)).text ?? '';
    }
  };
  function syncControls(opts) {
    for (const key of [...Object.keys(choices),'district','complex',...amountKeys]) {
      if (key === 'ready') control(key).checked = Boolean(opts[key]);
      else control(key).value = opts[key] ?? '';
    }
    sheetType.value = type.value;
    syncMoney();
  }
  function paint(opts) {
    syncControls(opts);
    error.textContent = '';
    clear.hidden = sheetClear.hidden = !Object.keys(opts).some(key => key !== 'sort');
    $('#sort-note').hidden = opts.type !== '월세' || opts.sort !== 'price';
    const chipKeys = Object.keys(opts).filter(key => key !== 'sort' && (!key.startsWith('max') || opts[key.replace('max','min')] == null));
    active.replaceChildren(...chipKeys.map(key => {
      const value = opts[key];
      const pair = amountKeys.includes(key) ? (key.endsWith('Rent') ? ['minRent','maxRent'] : ['minPrice','maxPrice']) : [key];
      const [min,max] = pair.map(k => opts[k]);
      const money = pair.length === 2 ? `${key.endsWith('Rent') ? '월세' : priceLabelOf(type.value)} ${min != null && max != null ? `${wonFromManwon(+min)}~${wonFromManwon(+max)}` : min != null ? `${wonFromManwon(+min)}부터` : `${wonFromManwon(+max)}까지`}` : null;
      const caption = key === 'area' ? control(key).selectedOptions[0].textContent : key === 'complex' ? complexes.find(c => c.slug === value).name :
        key === 'rooms' ? value === '4+' ? '방 4개 이상' : `방 ${value}개` : key === 'ready' ? '즉시 입주' : money ?? value;
      const button = el('button',`${caption} ×`,{type:'button','aria-label':`${caption} 지우기`});
      button.addEventListener('click',() => {for (const k of pair) delete opts[k];apply(readFilters(new URLSearchParams(opts),complexes,dongs));(active.querySelector('button') || trigger.offsetParent && trigger || control('complex')).focus();});
      return button;
    }));
    render(opts);
  }
  const fromURL = () => readFilters(new URLSearchParams(location.search),complexes,dongs);
  function apply(opts) {
    const query = new URLSearchParams(opts).toString();
    const search = query ? `?${query}` : '';
    if (search !== location.search) history.pushState(null,'',`${location.pathname}${search}${location.hash}`);
    paint(opts);
  }
  let sheetKind = '';
  trigger.addEventListener('click',() => {syncControls(fromURL());sheetKind = sheetType.value;error.textContent = '';dialog.showModal();});
  sheetType.addEventListener('change',() => {
    for (const key of amountKeys) if (changedAmount(key,sheetKind,sheetType.value)) control(key).value = '';
    sheetKind = sheetType.value;
    error.textContent = '';
    syncMoney(sheetType.value);
  });
  for (const key of amountKeys) control(key).addEventListener('input',() => syncMoney(dialog.open ? sheetType.value : type.value));
  $('#close-conditions').addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => {if (mobile.matches) trigger.focus();});
  for (const button of [clear,sheetClear]) button.addEventListener('click',() => {
    const {sort} = fromURL();apply(sort ? {sort} : {});
    if (dialog.open) dialog.close();else (mobile.matches ? trigger : control('complex')).focus();
  });
  type.forEach(radio => radio.addEventListener('change',() => {
    const opts = fromURL();for (const key of amountKeys) if (changedAmount(key,opts.type,type.value)) delete opts[key];
    delete opts.type;
    if (type.value) opts.type = type.value;
    apply(opts);
  }));
  control('sort').addEventListener('change',() => apply(readFilters(new URLSearchParams({...fromURL(),sort:control('sort').value}),complexes,dongs)));
  function commit(focus = false) {
    const params = new URLSearchParams(new FormData(form));
    if (dialog.open) params.set('type',sheetType.value);
    for (const key of amountKeys) {
      const input = control(key), result = readManwon(input.value,moneyRules(key));
      if (input.disabled || result.error === 'empty') {params.delete(key);continue;}
      if (result.error) {error.textContent = moneyError(result.error,input.getAttribute('aria-label'),moneyRules(key));if (focus) input.focus();return;}
      params.set(key,result.value.toString());
    }
    for (const [min,max] of [['minPrice','maxPrice'],['minRent','maxRent']]) {
      if (params.get(min) && params.get(max) && +params.get(min) > +params.get(max)) {
        error.textContent = `최소 ${min.endsWith('Rent') ? '월세가 최대 월세' : '금액이 최대 금액'}보다 커요. 다시 적어 주세요.`;if (focus) control(min).focus();return;
      }
    }
    apply(readFilters(params,complexes,dongs));if (dialog.open) dialog.close();
  }
  fields.addEventListener('change',event => {
    if (!mobile.matches && !amountKeys.includes(event.target.name)) commit();
  });
  ready.addEventListener('change',() => {if (!mobile.matches) commit();});
  for (const key of amountKeys) control(key).addEventListener('blur',() => {
    if (!mobile.matches && control(key).value !== (fromURL()[key] ?? '')) commit();
  });
  form.addEventListener('submit',event => {event.preventDefault();commit(true);});
  fields.addEventListener('keydown',event => {
    if (!mobile.matches && event.key === 'Enter' && !event.isComposing && amountKeys.includes(event.target.name)) {
      event.preventDefault();commit(true);
    }
  });
  moveFields();mobile.addEventListener('change',moveFields);
  window.addEventListener('popstate',() => {if (dialog.open) dialog.close();paint(fromURL());});
  paint(fromURL());
}
