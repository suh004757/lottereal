import {$,el,requireResult,failureCallAfter} from './shared.mjs';
import {loadComplexes} from './complexData.mjs';
import {formComplex} from './formComplex.mjs';
import {SEEK_NEIGHBORHOODS,SEEK_BUDGET,SEEK_MONTHLY,seekPayload,seekSummary,validateSeek} from './seekModel.mjs';
import {readManwon} from '../../js/utils/manwonInput.mjs';
import {appendStatusReceipt,countSeekSource,requestStatusEnabled,seekSource,submitSeek} from './requestStatusIntegration.mjs';
import {accountNotice,appendAccountReceipt} from './memberRequests.mjs';

const QUICK_PLACES = ['잠실엘스','리센츠','트리지움','파크리오','잠실동','삼전동'];
const ROOM_PRESETS = new Map([['1','1개'],['2','2개'],['3','3개'],['4+','4개 이상']]);
const fold = value => String(value ?? '').replace(/\s/g,'').toLocaleLowerCase('ko-KR');
export async function showSeek(getAnonymousClient,{owner,check}) {
  const form = $('#seek-form');
  if (!form) return;
  const submit = form.querySelector('[type=submit]');
  // Block native navigation before any catalog or client request can settle.
  form.addEventListener('submit',event => event.preventDefault());
  const notice = $('#seek-unavailable');
  const status = $('#seek-status'), failureCall = failureCallAfter(status);
  let client, statusEnabled;
  try {
    client = await getAnonymousClient();
    if (await requireResult(client.rpc('pf_seek_enabled')) !== true) return;
    statusEnabled = await requestStatusEnabled(client);
  } catch { return; }
  if (!check()) return;
  const placeInput = $('#seek-place'), placeList = $('#seek-place-suggestions'), placeChips = $('#seek-places');
  const selectedPlaces = [];
  const params = new URLSearchParams(location.search);
  const choices = new Set(SEEK_NEIGHBORHOODS);
  let placesTouched = false;
  const source = seekSource(params.get('from'));
  if (source === 'zigbang') {
    $('.seek-intro h1').textContent = '찾으시는 집, 저희가 찾아볼게요';
    $('.seek-intro p').prepend('직방에서 문의해 주셔서 고맙습니다. ');
  }
  const type = params.get('type');
  const typeControl = form.elements.transaction_type;
  if ([...typeControl].some(input => input.value === type)) typeControl.value = type;

  if (SEEK_NEIGHBORHOODS.includes(params.get('place'))) selectedPlaces.push(params.get('place'));
  const rooms = ROOM_PRESETS.get(params.get('rooms'));
  if (rooms) form.elements.rooms.value = rooms;
  form.elements.budget_manwon.value = readManwon(params.get('maxPrice'),SEEK_BUDGET).value?.toString() ?? '';
  form.elements.monthly_rent_manwon.value = readManwon(params.get('maxRent'),SEEK_MONTHLY).value?.toString() ?? '';

  function closeSuggestions() {placeList.hidden = true;placeInput.setAttribute('aria-expanded','false');placeInput.removeAttribute('aria-activedescendant');}
  function paintPlaces() {
    const shown = [...selectedPlaces,...QUICK_PLACES.filter(name => !selectedPlaces.includes(name))];
    placeChips.replaceChildren(...shown.map(name => {
      const label = el('label'), input = el('input',null,{type:'checkbox',value:name});
      input.checked = selectedPlaces.includes(name);
      input.disabled = !input.checked && selectedPlaces.length >= 3;
      input.addEventListener('change',() => {
        placesTouched = true;
        if (input.checked) selectedPlaces.push(name); else selectedPlaces.splice(selectedPlaces.indexOf(name),1);
        paintPlaces();paintError('places','');updatePreview();
        [...placeChips.querySelectorAll('input')].find(node => node.value === name)?.focus();
      });
      label.append(input,el('span',name));return label;
    }));
    placeInput.disabled = selectedPlaces.length >= 3;
    placeInput.placeholder = selectedPlaces.length >= 3 ? '3곳을 모두 골랐어요' : '';
  }
  function addPlace(name) {
    if (!name || selectedPlaces.includes(name) || selectedPlaces.length >= 3) return;
    placesTouched = true;
    selectedPlaces.push(name);placeInput.value = '';paintPlaces();closeSuggestions();paintError('places','');updatePreview();placeInput.focus();
  }
  function suggestions() {
    const query = fold(placeInput.value);
    if (!query || placeInput.disabled) {closeSuggestions();return;}
    const found = [...choices].filter(name => !selectedPlaces.includes(name) && fold(name).includes(query)).slice(0,6);
    placeList.replaceChildren(...found.map((name,index) => {
      const option = el('li',name,{role:'option',id:`seek-place-option-${index}`,'aria-selected':'false'});
      option.addEventListener('pointerdown',event => {event.preventDefault();addPlace(name);});return option;
    }));
    placeList.hidden = !found.length;placeInput.setAttribute('aria-expanded',String(Boolean(found.length)));
  }
  placeInput.addEventListener('input',() => {placesTouched = true;suggestions();});
  placeInput.addEventListener('blur',() => setTimeout(closeSuggestions));
  placeInput.addEventListener('keydown',event => {
    const options = [...placeList.querySelectorAll('[role=option]')];
    if (event.key === 'Escape') {closeSuggestions();return;}
    if (event.key === 'Enter' && !placeList.hidden) {
      event.preventDefault();addPlace((options.find(node => node.getAttribute('aria-selected') === 'true') ?? options[0])?.textContent);return;
    }
    if (!['ArrowDown','ArrowUp'].includes(event.key) || !options.length) return;
    event.preventDefault();const active = options.findIndex(node => node.getAttribute('aria-selected') === 'true');
    const next = event.key === 'ArrowDown' ? (active+1)%options.length : (active<1 ? options.length-1 : active-1);
    options.forEach((node,index) => node.setAttribute('aria-selected',String(index === next)));
    placeInput.setAttribute('aria-activedescendant',options[next].id);options[next].scrollIntoView({block:'nearest'});
  });

  const selected = name => [...form.querySelectorAll(`[name="${name}"]:checked`)].map(input => input.value);
  function rawValues() {return {transaction_type:form.elements.transaction_type.value,places:[...selectedPlaces],budget_manwon:form.elements.budget_manwon.value,monthly_rent_manwon:form.elements.monthly_rent_manwon.value,rooms:form.elements.rooms.value,move_in:form.elements.move_in.value,needs:selected('needs'),phone:form.elements.phone.value,name:form.elements.name.value,publish_preview:form.elements.publish_preview.checked,privacy_consent:form.elements.privacy_consent.checked};}
  function paintError(key,message) {
    const error = $(`#error-${key}`), control = key === 'places' ? placeInput : key === 'budget' ? form.elements.budget_manwon : key === 'monthly' ? form.elements.monthly_rent_manwon : key === 'needs' ? form.querySelector('[name="needs"]') : form.elements[key];
    if (error) error.textContent = message;
    if (control) {if (message) control.setAttribute('aria-invalid','true');else control.removeAttribute('aria-invalid');}
  }
  function limitNeeds() {
    const checked = selected('needs');
    for (const input of form.querySelectorAll('[name=needs]')) input.disabled = checked.length >= 3 && !input.checked;
  }
  function updateMoney() {
    const transaction = form.elements.transaction_type.value, monthly = ['월세','단기임대'].includes(transaction);
    $('#budget-label').textContent = transaction === '매매' ? '가격은 얼마까지 괜찮으세요?' : '보증금은 얼마까지 괜찮으세요?';
    $('#monthly-row').hidden = !monthly;form.elements.monthly_rent_manwon.disabled = !monthly;
    if (!monthly) paintError('monthly','');
    $('#budget-output').textContent = readManwon(form.elements.budget_manwon.value,SEEK_BUDGET).text ?? '';
    $('#monthly-output').textContent = readManwon(form.elements.monthly_rent_manwon.value,SEEK_MONTHLY).text ?? '';
  }
  function wantCard(value) {
    const summary = seekSummary(value), item = el('li',null,{class:'want'});
    item.append(el('p',summary.type,{class:'want-type'}),el('h3',summary.places),el('p',summary.price,{class:'want-price'}),el('p',summary.details,{class:'want-more'}),el('p','이렇게 보여요',{class:'fine'}));return item;
  }
  function updatePreview() {
    const target = $('#seek-preview');
    target.hidden = !form.elements.publish_preview.checked;
    if (target.hidden) {target.replaceChildren();return;}
    const {value,errors} = validateSeek({...rawValues(),phone:'01000000000',privacy_consent:true});
    if (errors.places || errors.budget || errors.monthly) target.replaceChildren(el('li','지역과 예산을 고르면 공개될 모습을 미리 볼 수 있어요.',{class:'want'}));
    else target.replaceChildren(wantCard(value));
  }
  form.addEventListener('input',event => {
    if (!submit.disabled) status.hidden = failureCall.hidden = true;
    if (event.target.name === 'needs') limitNeeds();
    if (['transaction_type','budget_manwon','monthly_rent_manwon'].includes(event.target.name)) updateMoney();
    const map = {budget_manwon:'budget',monthly_rent_manwon:'monthly'};
    const key = map[event.target.name] ?? event.target.name;
    if ($(`#error-${key}`)?.textContent) paintError(key,validateSeek(rawValues()).errors[key] || '');
    updatePreview();
  });
  paintPlaces();limitNeeds();updateMoney();updatePreview();

  let pending = false;
  form.querySelector('[type=submit]').before(accountNotice());
  form.addEventListener('submit',async event => {
    event.preventDefault();if (!check() || pending || submit.disabled) return;
    placesTouched = true;
    const {value,errors} = validateSeek(rawValues());
    for (const key of ['places','budget','monthly','needs','phone','name','privacy_consent']) paintError(key,errors[key] || '');
    const first = Object.keys(errors)[0];
    if (first) {
      failureCall.hidden = true;status.hidden = false;status.textContent = `${Object.keys(errors).length}개 항목을 확인해 주세요.`;
      const focus = first === 'places' ? placeInput : first === 'budget' ? form.elements.budget_manwon : first === 'monthly' ? form.elements.monthly_rent_manwon : form.elements[first];focus?.focus();return;
    }
    const original = submit.textContent;
    status.hidden = failureCall.hidden = true;pending = true;submit.setAttribute('aria-disabled','true');submit.textContent = '보내는 중…';
    try {
      const token = await submitSeek(client,seekPayload(value),statusEnabled);
      countSeekSource(client,token,source);
      if (!check()) return;
      const receipt = el('section',null,{class:'panel seek-receipt',tabindex:'-1'});
      receipt.append(el('h2','조건을 받았습니다'),el('p','롯데부동산이 조건을 확인하고 전화드리겠습니다.'),el('p',value.publish_preview ? '공개를 요청한 조건은 확인을 마친 뒤 이름과 전화번호 없이 최대 30일 동안 보입니다.' : '남긴 조건은 상담에만 사용합니다.',{class:'fine'}),el('a','매물 둘러보기',{href:'index.html',class:'button'}));
      appendStatusReceipt(receipt,token);
      form.replaceWith(receipt);receipt.focus();
      void appendAccountReceipt(receipt,token,owner);
    } catch (error) {
      if (!check()) return;
      if (error?.code === '55000') {submit.disabled = true;notice.hidden = false;}
      status.hidden = failureCall.hidden = false;
      status.textContent = submit.disabled ? '지금은 조건을 보낼 수 없어요. 적은 내용은 아래에서 확인하거나 복사할 수 있어요.' : '조건을 보내지 못했어요. 잠시 후 다시 시도하거나 전화해 주세요.';
      status.focus();
    } finally {pending = false;submit.removeAttribute('aria-disabled');submit.textContent = original;}
  });
  submit.disabled = false;
  notice.hidden = true;
  form.hidden = false;
  void loadComplexes().then(({complexes}) => {
    for (const item of complexes) choices.add(item.name);
    if (form.isConnected && document.activeElement === placeInput && placeInput.value) suggestions();
  }).catch(() => {});
  void formComplex(params).then(requested => {
    if (!requested || !form.isConnected || !check()) return;
    const preset = [...new Set([requested.name,requested.dong])];
    for (const name of preset) choices.add(name);
    if (placesTouched) return;
    selectedPlaces.push(...preset.filter(name => !selectedPlaces.includes(name)));
    paintPlaces();updatePreview();
  });
}
