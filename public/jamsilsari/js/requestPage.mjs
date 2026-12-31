import {$,el,failureCallAfter} from './shared.mjs';
import {MONEY_EXAMPLE} from '../../js/utils/manwonInput.mjs';
import {PHONE_EXAMPLE} from '../../js/utils/formInput.mjs';
import {ENABLE_REQUESTS} from './config.mjs';
import {PUBLIC_UUID} from './seekModel.mjs';
import {AMOUNTS,COMPLEX_ADDRESSES,PROPERTY_TYPES,OWNER_ROLES,REQUIRED_AMOUNTS,complexAutofill,formatManwon,submissionErrorMessage,validateRequest} from './listingRequestForm.mjs';
import {appendStatusReceipt,requestStatusEnabled,submitListingRequest} from './requestStatusIntegration.mjs';
import {accountNotice,appendAccountReceipt} from './memberRequests.mjs';
import {saveBuildingTransfer,takeBuildingTransfer} from '../../js/buildingTransfer.mjs';
import {formComplex} from './formComplex.mjs';
// The amount boxes depend on the deal type, so the step says what to do before any box exists.
const PRICE_HELP = {waiting:'위에서 거래 유형을 고르면 금액 칸이 나와요.',ready:'만원 단위로 적어 주세요. 읽기 쉬운 금액을 바로 아래에 보여 드려요.'};
export async function showRequest(getAnonymousClient,{owner,check}) {
  if (!ENABLE_REQUESTS) return;
  const preset = await formComplex(new URLSearchParams(location.search));
  if (!check()) return;
  const complexNames = [...new Set([...Object.keys(COMPLEX_ADDRESSES),...(preset ? [preset.name] : [])])];
  const form = $('#request-form'), controls = new Map();
  const summary = el('p',null,{id:'request-status',role:'status',tabindex:'-1',hidden:''});
  const fields = (name,label,options,attrs = {}) => {
    const wrap = el('label',label);
    const input = el(Array.isArray(options) ? 'select' : options === 'textarea' ? 'textarea' : 'input',null,{name,...attrs});
    if (Array.isArray(options)) input.append(el('option','선택해 주세요',{value:''}),...options.map(text => el('option',text)));
    if (attrs.type === 'checkbox') {wrap.className = 'check';wrap.prepend(input);} else wrap.append(input);
    const box = el('div',null,{class:['address_text','description','owner_role'].includes(name) ? 'request-wide-field' : 'request-field'});
    const error = el('span',null,{class:'field-error',id:`error-${name}`});
    box.append(wrap);
    const hint = {district:'예: 잠실동',address_text:'도로명과 건물번호 또는 번지를 적어 주세요.',area_m2:'예: 84.5 또는 84㎡',owner_phone:PHONE_EXAMPLE}[name] ?? (Object.hasOwn(AMOUNTS,name) ? MONEY_EXAMPLE : '');
    if (hint) box.append(el('small',hint,{class:'fine',id:`help-${name}`}));
    box.append(error); input.setAttribute('aria-describedby',`${hint ? `help-${name} ` : ''}${error.id}`);
    controls.set(name,{label:wrap,input,error,box});
    return box;
  };
  const group = (number,title,help,...children) => {const fieldset = el('fieldset');fieldset.append(el('legend',`${number}. ${title}`),el('p',help,{class:'step-help'}),...children);return fieldset;};
  const required = {required:''};
  const agentNote = el('p','소유자 본인이 아니면 소유자의 중개 의뢰와 광고 동의를 따로 확인합니다. 확인이 끝나기 전에는 광고를 올리지 않습니다.',{class:'step-help',hidden:''});
  const privacy = el('ul',null,{class:'consent-facts'});
  privacy.append(...['필수: 거래 유형, 매물 종류, 동, 매물 주소와 단지 이름(단지를 고른 경우), 거래 유형별 필수 금액, 의뢰인 구분, 이름, 전화번호',
    '선택: 면적, 입주 희망일, 전할 내용, 단기임대 금액',
    '보유기간: 접수일부터 최대 30일간 보관하며, 보유기간이 만료되거나 그 전에 게시·거절·철회로 접수 처리가 끝나면 관리자가 확인하여 접수 시 수집한 개인정보를 지체 없이 삭제합니다.',
    '접수 확인을 위해 사장님이 지정한 관리자에게 카카오톡으로 거래 유형·매물 종류·동 단위 지역·금액, 면적·대략적인 입주 시기(입력한 경우), 정해진 요청 유형 또는 확인 안내, 관리자 화면 링크를 보낼 수 있습니다. 이름·연락처·상세주소·전할 내용 원문은 보내지 않습니다. 알림 보관은 카카오 정책과 관리자 채팅 설정에 따릅니다.',
    '동의를 거부할 수 있습니다. 필수 정보에 동의하지 않으면 온라인 접수가 어렵지만, 선택 정보는 적지 않아도 접수됩니다.',
    '열람·정정·삭제와 동의 철회는 0507-1402-5055로 요청해 주세요.'].map(text => el('li',text)));
  // Everything the office can also ask by phone waits behind one line.
  const extras = el('details',null,{class:'request-extras'});
  extras.append(el('summary','면적, 입주일, 전할 내용도 적기 (선택)'),
    fields('area_m2','면적 (㎡, 선택)','input',{inputmode:'decimal'}),fields('available_from','입주 희망일 (선택)','input',{type:'date'}),
    fields('description','전할 내용 (선택, 1,000자까지)','textarea',{rows:'4'}));
  form.append(summary,
    group(1,'어떤 집인가요?','자세한 내용은 전화로 여쭤볼게요.',fields('transaction_type','거래 유형 (필수)',Object.keys(REQUIRED_AMOUNTS),required),
      fields('property_type','매물 종류 (필수)',PROPERTY_TYPES,required),
      fields('complex_name','아파트 단지 (선택)',complexNames),
      fields('district','동 이름 (필수)','input',required),
      fields('address_text','매물 주소 (필수)','input',required)),
    group(2,'가격을 알려 주세요',PRICE_HELP.waiting,
      ...Object.entries(AMOUNTS).map(([key,label]) => fields(key,`${label} (만원)`,'input',{inputmode:'decimal'})),
      extras),
    group(3,'연락받을 분','접수 확인을 위해 전화드립니다.',fields('owner_role','의뢰인 구분 (필수)',OWNER_ROLES,required),
      fields('owner_name','이름 (필수)','input',{...required,autocomplete:'name'}),
      fields('owner_phone','전화번호 (필수)','input',{...required,type:'tel',autocomplete:'tel',inputmode:'tel'}),
      agentNote),
    group(4,'동의해 주세요','롯데공인중개사사무소가 요청을 접수하고, 의뢰 내용과 거래 가능 여부를 확인하고, 연락드리는 데 씁니다.',
      privacy,
      fields('privacy_consent','필수 정보의 수집·이용에 동의합니다 (필수).','input',{...required,type:'checkbox'}),
      fields('optional_consent','선택 정보의 수집·이용에 동의합니다 (선택).','input',{type:'checkbox'}),
      fields('brokerage_consent','롯데공인중개사사무소에 이 매물의 중개를 의뢰하고, 거래 조건과 광고 권한을 확인해 달라고 요청합니다. 확인이 끝난 뒤 매물 정보를 광고하는 데 동의합니다. 이름과 전화번호는 광고에 공개하지 않습니다 (필수).','input',{...required,type:'checkbox'})));
  const submit = el('button','등록 요청 보내기',{type:'submit',class:'primary',disabled:''});
  const failureCall = failureCallAfter(summary);
  const address = controls.get('address_text');
  const buildingLink = el('a','건물 정보 불러오기',{class:'request-lookup',href:'building.html'});
  buildingLink.addEventListener('click',event => {
    if (!check()) {event.preventDefault();return;}
    saveBuildingTransfer('lookup',{address:address.input.value},owner);
  });
  address.box.append(buildingLink,el('p','조회하려면 로그인해야 해요. 조회 없이도 접수할 수 있어요.',{class:'step-help'}));
  const transfer = takeBuildingTransfer('customer',owner);
  if (transfer) {
    address.input.value = transfer.address;
    controls.get('district').input.value = /^서울 송파구 ([가-힣]+동) /.exec(transfer.address)?.[1] ?? '';
    if (Number.isFinite(transfer.unit?.area)) {controls.get('area_m2').input.value = String(transfer.unit.area);extras.open = true;}
  }
  form.append(accountNotice(),submit);
  const submitCopy = submit.textContent;
  const type = controls.get('transaction_type').input;
  const complex = controls.get('complex_name').input;
  let complexAutofilled = {};
  function fillComplex() {
    const district = controls.get('district').input;
    const next = complexAutofill(complex.value,{district:district.value,address_text:address.input.value},complexAutofilled,preset);
    district.value = next.values.district;
    address.input.value = next.values.address_text;
    complexAutofilled = next.autofilled;
    // The complex already tells us the 동, so there is nothing to type.
    controls.get('district').box.hidden = Boolean(complexAutofilled.district);
  }
  const property = controls.get('property_type').input;
  function changeProperty() {
    const apartment = property.value === '아파트';
    controls.get('complex_name').box.hidden = complex.disabled = !apartment;
    if (!apartment && complex.value) {complex.value = '';fillComplex();}
  }
  property.addEventListener('change',changeProperty);
  complex.addEventListener('change',fillComplex);
  if (preset && !transfer) {property.value = '아파트';complex.value = preset.name;fillComplex();}
  changeProperty();
  for (const key of Object.keys(AMOUNTS)) {
    const entry = controls.get(key), live = el('output',null,{class:'amount-live','aria-live':'polite',for:entry.input.name});
    entry.box.append(live);
    entry.input.addEventListener('input',() => {live.textContent = formatManwon(entry.input.value);});
  }
  function changeType() {
    const shown = {매매:['price_manwon'],전세:['deposit_manwon'],월세:['deposit_manwon','monthly_rent_manwon'],단기임대:Object.keys(AMOUNTS)};
    controls.get('description').box.closest('fieldset').querySelector('.step-help').textContent = type.value ? PRICE_HELP.ready : PRICE_HELP.waiting;
    for (const [key,label] of Object.entries(AMOUNTS)) {
      const entry = controls.get(key);
      const needed = Boolean(REQUIRED_AMOUNTS[type.value]?.includes(key));
      entry.box.hidden = !shown[type.value]?.includes(key);
      entry.input.disabled = entry.box.hidden;
      entry.input.required = needed;
      entry.label.firstChild.textContent = `${label} (만원)${needed ? ' · 필수' : ''}`;
      if (entry.box.hidden) paintField(entry,'');
    }
  }
  // Optional consent is only a question once something optional is written.
  function syncOptionalConsent() {
    const keys = ['area_m2','available_from','description',...(type.value === '단기임대' ? Object.keys(AMOUNTS) : [])];
    const consent = controls.get('optional_consent');
    consent.box.hidden = !keys.some(key => controls.get(key).input.value.trim());
    if (consent.box.hidden) {consent.input.checked = false;paintField(consent,'');}
  }
  form.addEventListener('input',syncOptionalConsent);
  form.addEventListener('change',syncOptionalConsent);
  function values() {
    const raw = Object.fromEntries(new FormData(form));
    raw.privacy_consent = controls.get('privacy_consent').input.checked;
    raw.optional_consent = controls.get('optional_consent').input.checked;
    raw.brokerage_consent = controls.get('brokerage_consent').input.checked;
    return raw;
  }
  function paintField({input,error},message) {
    error.textContent = message;
    if (message) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid');
  }
  function tell(text, focus = true) {summary.hidden = false;summary.textContent = text;if (focus) summary.focus();}
  type.addEventListener('change',changeType);
  const role = controls.get('owner_role').input;
  role.addEventListener('change',() => {agentNote.hidden = !role.value || role.value === '소유자';});
  changeType();
  syncOptionalConsent();
  form.addEventListener('input',event => {
    const entry = controls.get(event.target.name);
    if (entry?.error.textContent) paintField(entry,validateRequest(values()).errors[event.target.name] || '');
  });
  let pending = false, receiptUncertain = false;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (!check() || pending || receiptUncertain) return;
    const {payload,errors} = validateRequest(values());
    for (const [key,entry] of controls) paintField(entry,errors[key] || '');
    const invalid = [...controls].filter(([key]) => errors[key]);
    if (invalid.some(([,entry]) => extras.contains(entry.input))) extras.open = true;
    if (invalid.length) {tell(`${invalid.length}개 항목을 확인해 주세요.`,false);invalid[0][1].input.focus();return;}
    summary.hidden = failureCall.hidden = true;
    pending = true; submit.setAttribute('aria-disabled','true'); submit.textContent = '보내는 중…';
    let submissionStarted = false;
    try {
      const client = await getAnonymousClient();
      const seekId = new URLSearchParams(location.search).get('seek');
      if (seekId && PUBLIC_UUID.test(seekId)) payload.seek_public_id = seekId;
      const statusEnabled = await requestStatusEnabled(client);
      if (!check()) return;
      submissionStarted = true;
      const token = await submitListingRequest(client,payload,statusEnabled);
      if (!check()) return;
      form.reset();
      const receipt = el('section',null,{class:'panel',tabindex:'-1'});
      receipt.append(el('h2','등록 요청을 받았습니다'),el('p','롯데공인중개사사무소가 전화로 확인한 뒤 게시합니다.'));
      appendStatusReceipt(receipt,token);
      form.replaceWith(receipt); receipt.focus();
      void appendAccountReceipt(receipt,token,owner);
    } catch (error) {
      if (!check()) return;
      failureCall.hidden = false;
      const known = submissionErrorMessage(error);
      if (known) tell(known);
      else if (submissionStarted) {
        receiptUncertain = true;
        tell('접수 여부를 확인하지 못했습니다. 중복 접수를 피하려면 다시 보내기 전에 전화로 확인해 주세요.');
      } else tell('온라인 접수를 시작하지 못했습니다. 잠시 후 다시 시도하거나 전화해 주세요.');
    } finally {
      pending = false;
      if (!receiptUncertain) submit.removeAttribute('aria-disabled');
      submit.textContent = submitCopy;
    }
  });
  submit.disabled = false;
  $('#request-closed').hidden = true; form.hidden = false; form.classList.add('request-form');
}
