import {el} from './shared.mjs';
import {memberDisplayComplete, listingDraftFromForm, validListingEvidence} from './memberListingForm.mjs';

const seoulDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
export function todayInSeoul() {
  const parts = Object.fromEntries(seoulDate.formatToParts().map(({type,value}) => [type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
import {FEE_BASES, FEE_ITEMS, FLOOR_BANDS, PARKING_BASES, dongOf, memberLegalFacts} from './legalListing.mjs';

const facts = [
  ['location','소재지 (지번·동까지, 호수 제외. 아파트는 건물 동 필수, 한 동뿐이면 단일동. 예: 서울 송파구 잠실동 40, 101동)'],['area','전용면적(㎡)','number'],['use','용도'],['floor','해당 층','number'],['floor_band','층수 공개를 원하지 않을 때만: 저·중·고','text',FLOOR_BANDS],['total_floors','총층수','number'],
  ['rooms','방 수','number'],['baths','욕실 수','number'],['direction','방향'],['direction_basis','방향 기준'],['approved_on','사용승인일','date'],
  ['move_in','입주가능일(즉시 또는 YYYY-MM-DD)'],['parking','주차대수','number'],['parking_basis','주차대수 기준','text',PARKING_BASES],['fee','관리비(만원)','number'],['fee_basis','관리비 부과 방식','text',FEE_BASES],
  ...FEE_ITEMS.map(key => [`fee_item_${key}`,`관리비 중 ${key} (만원, 확인된 금액만)`,'number']),
  ...FEE_ITEMS.map(key => [`fee_include_${key}`,`관리비에 ${key} 포함`,'checkbox']),
  ['fee_unitemized','비목별 금액을 확인할 수 없음 (사유를 가격 근거 메모에 적기)','checkbox'],
];
const amounts = [['price','매매 예정가(만원)'],['deposit','보증금(만원)'],['rent','월 차임(만원)']];
const amountKeys = {매매:['price'],전세:['deposit'],월세:['deposit','rent']};

export function officeDraft({save,allowPhotos = false} = {}) {
  const form = el('form',null,{class:'panel','aria-labelledby':'office-draft-heading'});
  const fields = new Map();
  function field(group,name,label,type='text',options) {
    const input = options ? el('select',null,{name}) : el('input',null,{name,type});
    if (options) for (const option of ['',...options]) input.append(el('option',option || '선택',{value:option}));
    if (type === 'number') input.step = 'any';
    if (type === 'text' && !options) input.maxLength = name === 'title' ? 60 : 300;
    const wrap = el('label',label); wrap.append(input); group.append(wrap);
    fields.set(name,{input,wrap});
    return input;
  }
  function group(label) {
    const box = el('fieldset'); box.append(el('legend',label)); form.append(box); return box;
  }
  const heading = el('h2','광고 표시 입력',{id:'office-draft-heading',tabindex:'-1'});
  form.append(heading,el('p',save ? '필수 광고 표시와 근거를 확인한 뒤 게시하거나 수정합니다.' : '이 화면은 입력 검토용입니다. 서버에 저장하거나 게시하지 않습니다.'));
  const basics = group('매물 기본 정보');
  field(basics,'title','제목');
  const tx = field(basics,'transaction_type','거래형태','text',Object.keys(amountKeys));
  for (const [name,label,type,options] of facts) field(basics,name,label,type,options);
  const cost = group('거래 예정 가격');
  for (const [name,label] of amounts) field(cost,name,label,'number');
  const mandate = group('광고 의뢰 근거');
  const role = field(mandate,'client_role','의뢰인 구분','text',['소유자','임차인','공동중개사무소']);
  field(mandate,'requested_on','의뢰일','date');
  field(mandate,'scope','광고 허락 범위');
  field(mandate,'co_broker_office','허락한 사무소');
  const price = group('가격 확인 근거');
  field(price,'kind','확인 자료','text',['의뢰인 제시','계약서 확인','등기·공부 확인','기타']);
  field(price,'checked_on','가격 확인일','date');
  field(price,'price_note','가격·관리비 근거 메모(기타, 비목 확인 불가 시 필수)');
  field(price,'co_brokerage','공동중개 가능','checkbox');
  function showField(name,visible) {
    const {input,wrap} = fields.get(name);
    wrap.hidden = !visible; input.disabled = !visible;
  }
  function sync() {
    const relevant = Object.hasOwn(amountKeys,tx.value) ? amountKeys[tx.value] : [];
    for (const [name] of amounts) showField(name,relevant.includes(name));
    showField('co_broker_office',role.value === '공동중개사무소');
    const flat = fields.get('fee_basis').input.value === '정액 관리비';
    for (const key of FEE_ITEMS) showField(`fee_item_${key}`,flat);
    showField('fee_unitemized',flat);
    const metered = fields.get('fee_basis').input.value === '사용량에 따라 부과';
    for (const key of FEE_ITEMS) showField(`fee_include_${key}`,metered);
  }
  tx.addEventListener('change',sync); role.addEventListener('change',sync); fields.get('fee_basis').input.addEventListener('change',sync); sync();
  const result = el('p',null,{role:'status'});
  const submit = el('button',save ? '게시 내용 확인' : '광고 표시 검토',{type:'submit',class:'button'});
  let photos;
  if (save && allowPhotos) {
    photos = el('input',null,{type:'file',accept:'image/jpeg,image/png,image/webp',multiple:''});
    const label = el('label','추가 사진 (최대 8장, 각 20MB)');
    label.append(photos); form.append(label);
  }
  form.append(submit,result);
  let existing = null;
  function load(draft) {
    existing = draft;
    form.reset();
    const initial = {...draft.legal_display,...draft.mandate_basis,...draft.price_basis,
      title:draft.title,transaction_type:draft.transaction_type,price_note:draft.price_basis.note};
    delete initial.note;
    for (const [key,value] of Object.entries(initial.fee_items ?? {})) initial[`fee_item_${key}`] = value;
    fields.get('fee_unitemized').input.checked = initial.fee_unitemized === true;
    for (const key of FEE_ITEMS) fields.get(`fee_include_${key}`).input.checked = (initial.fee_includes ?? []).includes(key);
    delete initial.fee_items; delete initial.fee_unitemized; delete initial.fee_includes;
    for (const [name,value] of Object.entries(initial)) {
      if (value != null && fields.has(name)) fields.get(name).input.value = String(value);
    }
    fields.get('co_brokerage').input.checked = draft.co_brokerage;
    sync();
    heading.textContent = '광고 표시 수정';
    submit.textContent = '수정 내용 확인';
    result.textContent = '기존 사진과 설명은 유지합니다.';
    heading.focus();
  }
  form.addEventListener('submit',event => {
    event.preventDefault();
    const draft = listingDraftFromForm(new FormData(form));
    const d = draft.legal_display;
    const today = todayInSeoul();
    if (!draft.title || !dongOf(d.location) || /\d\s*호(?![가-힣])/.test(d.location) || !memberLegalFacts(d,draft.transaction_type)) {
      result.textContent = '필수 광고 표시가 비어 있거나 올바르지 않습니다. 소재지와 거래형태, 가격 등 입력값을 확인해 주세요.'; return;
    }
    if (!memberDisplayComplete(d)) {
      result.textContent = '아파트는 소재지에 건물 동을 적고, 사용량에 따라 부과하는 관리비는 포함된 항목을 골라 주세요.'; return;
    }
    if (d.fee_unitemized && !draft.price_basis.note) {
      result.textContent = '비목별 관리비를 확인할 수 없는 사유를 근거 메모에 적어 주세요.'; return;
    }
    if (!validListingEvidence(draft.mandate_basis,draft.price_basis,today)) {
      result.textContent = '광고 의뢰 근거와 가격 확인 근거를 확인해 주세요.'; return;
    }
    if (!save) {result.textContent = '광고 표시와 근거를 확인했습니다. 서버에 저장되지 않았습니다.'; return;}
    if (existing) {
      draft.photo_paths = [...existing.photo_paths];
      if (existing.description != null) draft.description = existing.description;
    }
    save(draft,today,result,photos ? Array.from(photos.files) : []);
  });
  function fillBlanks({tx:parsed,fields:values}) {
    if (!tx.value && parsed && Object.hasOwn(amountKeys,parsed)) {tx.value = parsed; sync();}
    for (const [name,value] of Object.entries(values)) {
      if ((name === 'price' || name === 'deposit' || name === 'rent') && parsed !== tx.value) continue;
      const input = fields.get(name)?.input;
      if (input && !input.disabled && !input.value && (typeof value === 'string' || Number.isFinite(value))) input.value = String(value);
    }
    sync();
  }
  return {form,fillBlanks,load,submit};
}
