import {loadComplexes, matchComplex} from '../jamsilsari/js/complexData.mjs';
import {COMPLEX_ADDRESSES} from '../jamsilsari/js/listingRequestForm.mjs';
import {SERVICE_DONGS,dongOf} from '../jamsilsari/js/legalListing.mjs';
import {lookupBuildingRegister, mountBuildingRegister} from './buildingRegister.mjs';

export function mountWizardBuildingRegister(form, getClient) {
  return mountBuildingRegister({form,address:form.elements.namedItem('address'),root:form.querySelector('[data-building-register]'),
    lookup:async payload => lookupBuildingRegister(await getClient(),payload),
    anchor:input => {
      const wrapper = input.closest('.admin-field');
      return wrapper.previousElementSibling?.classList.contains('listing-choice-group') ? wrapper.previousElementSibling : wrapper;
    }});
}

export function suggestedChannel({address, use, transactionType, complexDong}) {
  const addressOk = SERVICE_DONGS.includes(dongOf(address)) || SERVICE_DONGS.includes(complexDong);
  const home = !use?.trim() || /아파트|주택|빌라|오피스텔|주거/.test(use);
  if (addressOk && home && transactionType !== '단기임대') return ['jamsilsari','잠실살이에서 다루는 동네의 집이라 잠실살이를 골랐어요.'];
  return ['lotte',address ? '잠실살이에서 다루는 동네나 매물 종류가 아니라 롯데부동산을 골랐어요.' : '주소를 적으면 어느 곳에 올릴지 다시 골라 드려요.'];
}

const choices = {
  transactionType:['어떤 거래인가요?'], rooms:['방 수','1','2','3','4'], baths:['욕실 수','1','2','3'],
  direction:['방향','남향','남동향','남서향','동향','서향','북향','북동향','북서향'],
  move_in_mode:['언제 들어올 수 있나요?'], fee_basis:['관리비는 어떻게 내나요?'], parking_basis:['주차대수는 어떤 기준인가요?'], floor_band:['손님에게 층을 어떻게 보여줄까요?'],
};

export function mountWizardChoices(form) {
  const groups = new Map();
  function add(name, title, options) {
    const control = form.elements.namedItem(name);
    const wrapper = control.closest('.admin-field');
    const group = document.createElement('div');
    group.className = 'listing-choice-group';
    group.setAttribute('role','radiogroup');
    group.setAttribute('aria-label',title);
    wrapper.before(group);
    groups.set(name,{group,control,wrapper});
    render(name,options);
  }
  function render(name, options) {
    const {group,control} = groups.get(name);
    const heading = document.createElement('strong');
    heading.textContent = group.getAttribute('aria-label');
    group.replaceChildren(heading);
    const select = control.tagName === 'SELECT';
    const values = select ? [...control.options].filter(option => option.value || name === 'floor_band').map(option => [option.value, option.text]) : [...options.map(value => [value, name === 'area' ? `${value}㎡` : value]),['__custom','직접 적기']];
    for (const [value,text] of values) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `choice_${name}`;
      input.value = value;
      input.addEventListener('change', () => {
        control.value = value === '__custom' ? '' : value;
        groups.get(name).custom = value === '__custom';
        control.dispatchEvent(new Event('change',{bubbles:true}));
        if (value === '__custom') control.focus();
      });
      label.append(input,text);
      group.append(label);
    }
    groups.get(name).signature = select ? [...control.options].map(o => o.value).join('|') : '';
  }
  for (const [name,[label,...options]] of Object.entries(choices)) add(name,label,options);
  add('area','전용면적',[]);
  form.addEventListener('reset', () => { for (const group of groups.values()) group.custom = false; });
  return {
    areas(values) {render('area',values.map(String));},
    sync() {
      for (const [name,state] of groups) {
        const {control,group,wrapper} = state;
        const select = control.tagName === 'SELECT';
        if (select && state.signature !== [...control.options].map(o => o.value).join('|')) render(name,[]);
        const radios = [...group.querySelectorAll('input')];
        const match = radios.find(radio => radio.value === control.value || (name === 'direction' && radio.value === `${control.value}향`));
        const custom = !select && !match && (state.custom || Boolean(control.value));
        for (const radio of radios) radio.checked = radio === match || (custom && radio.value === '__custom');
        // With nothing to choose from, show the field itself instead of a lone '직접 적기'.
        const noChoice = !select && radios.length === 1;
        group.hidden = noChoice;
        wrapper.hidden = select || (!custom && !noChoice);
      }
    },
  };
}

const moneySteps = {price:[[10000,'+1억'],[1000,'+1천만'],[100,'+1백만']],deposit:[[10000,'+1억'],[1000,'+1천만'],[100,'+1백만']],monthlyRent:[[100,'+1백만'],[10,'+10만'],[1,'+1만']]};

// Prices are typed in 만원, where a missing zero is easy to overlook on a phone.
export function mountMoneyButtons(form) {
  for (const [name,steps] of Object.entries(moneySteps)) {
    const control = form.elements.namedItem(name);
    const row = document.createElement('div');
    row.className = 'listing-money-steps';
    const add = (text,change) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click',() => {
        control.value = change(Number(control.value) || 0);
        control.dispatchEvent(new Event('input',{bubbles:true}));
        control.dispatchEvent(new Event('change',{bubbles:true}));
      });
      row.append(button);
    };
    for (const [amount,text] of steps) add(text,value => String(value + amount));
    add('지우기',() => '');
    control.closest('.admin-money-field').append(row);
  }
}

export function mountComplexPicker(form, {changed, loadFacts, setAreas}) {
  const select = form.elements.namedItem('listingComplex');
  const note = form.querySelector('[data-complex-note]');
  const field = name => form.elements.namedItem(name);
  let catalog = [], generation = 0;
  loadComplexes().then(data => {
    catalog = data.complexes.filter(c => Object.hasOwn(COMPLEX_ADDRESSES,c.name));
    select.append(...catalog.map(c => new Option(c.name,c.slug)));
  }).catch(() => { note.textContent = '단지 목록을 읽지 못했어요. 주소를 직접 적어 주세요.'; });
  const auto = new Map();
  const set = (key,value) => {
    const control = field(key);
    if (!value || control.value) return false;
    control.value = String(value);
    if (!control.value) return false;
    auto.set(key,control.value);
    return true;
  };
  form.addEventListener('input', e => auto.delete(e.target.name));
  form.addEventListener('reset', () => { ++generation; auto.clear(); setAreas([]); note.textContent = ''; });
  async function apply(complex) {
    const token = ++generation;
    for (const [key,value] of auto) if (field(key).value === value) field(key).value = '';
    auto.clear();
    setAreas(complex?.areas?.map(row => row.area) || []);
    note.textContent = '';
    if (!complex) { changed(); return; }
    set('address',COMPLEX_ADDRESSES[complex.name]);
    set('use','아파트');
    changed();
    try {
      const facts = await loadFacts(complex,catalog);
      if (token !== generation || !matchComplexAddress(field('address').value,complex)) return;
      const filled = [];
      for (const [name,label] of [['total_floors','총층수'],['approved_on','사용승인일']]) if (set(name,facts?.[name])) filled.push(label);
      if (!field('parking').value && !field('parking_basis').value && facts?.parking_basis && facts?.parking != null) {
        set('parking',String(facts.parking)); set('parking_basis',facts.parking_basis); filled.push('주차');
      }
      if (filled.length) note.textContent = `지난 매물에서 가져왔어요: ${filled.join(', ')}`;
      changed();
    } catch { /* Manual input remains available. */ }
  }
  select.addEventListener('change', () => apply(catalog.find(c => c.slug === select.value)));
  return {infer() {
    const address = field('address').value;
    const result = catalog.find(c => sameRoad(address,c)) || matchComplex({title:field('title').value,legal_display:{location:address}},catalog);
    if (!select.value && result) { select.value = result.slug; return apply(result); }
  }, name:() => catalog.find(c => c.slug === select.value)?.name || '', dong() {
    return catalog.find(c => c.slug === select.value && sameRoad(field('address').value,c))?.dong;
  }};
}

function sameRoad(address, complex) {
  const base = COMPLEX_ADDRESSES[complex.name]?.replace(/^서울특별시 송파구 /,'');
  return Boolean(base && (address === base || address.endsWith(` ${base}`)));
}
function matchComplexAddress(address, complex) {
  return sameRoad(address,complex) || Boolean(matchComplex({legal_display:{location:address}},[complex]));
}
