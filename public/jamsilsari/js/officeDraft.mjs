import {el} from './shared.mjs';
import {markBuildingRegisterFields,mountBuildingRegister} from '../../js/buildingRegister.mjs';
import {hiddenFloorKnown,memberDisplayComplete,listingDraftFromForm,validListingEvidence,validMemberTitle,validMemberDescription,memberMoneyField,memberMoneyRules,readMemberNumber} from './memberListingForm.mjs';
import {readManwon,moneyError,MONEY_EXAMPLE} from '../../js/utils/manwonInput.mjs';
import {textLength} from '../../js/utils/formInput.mjs';

const seoulDate = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
export function todayInSeoul() {
  const parts = Object.fromEntries(seoulDate.formatToParts().map(({type,value}) => [type,value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
import {FEE_BASES, FEE_ITEMS, FLOOR_CHOICES, FLOOR_HINT, PARKING_BASES, dongOf, memberLegalFacts} from './legalListing.mjs';

const facts = [
  ['location','주소'],['area','전용면적(㎡)','number'],['use','용도'],['floor','해당 층','number'],['floor_band','손님에게 층을 어떻게 보여줄까요?','text',FLOOR_CHOICES],['total_floors','총층수','number'],
  ['rooms','방 수','number'],['baths','욕실 수','number'],['direction','방향'],['direction_basis','방향 기준'],['approved_on','사용승인일','date'],
  ['move_in','입주할 수 있는 날'],['parking','주차대수','number'],['parking_basis','주차대수 기준','text',PARKING_BASES],['fee','관리비(만원)','number'],['fee_basis','관리비 부과 방식','text',FEE_BASES],
  ...FEE_ITEMS.map(key => [`fee_item_${key}`,`관리비 중 ${key}(만원, 아는 것만)`,'number']),
  ...FEE_ITEMS.map(key => [`fee_include_${key}`,`관리비에 ${key} 포함`,'checkbox']),
  ['fee_unitemized','관리비 내역을 알 수 없음','checkbox'],
];
const HINTS = {
  title:'손님 목록에 보이는 이름이에요. 4~60자로 적어 주세요. 예: 잠실엘스 전세 84㎡ 남향',
  location:'번지와 건물 동까지 적고 호수는 빼 주세요. 한 동뿐이면 단일동. 예: 서울 송파구 잠실동 40, 101동',
  area:'건축물대장의 전용면적이에요. 공급면적이 아니에요. 예: 84.5 또는 84㎡',
  parking:'예: 세대당 0.5 또는 건물 전체 10',
  use:'건축물대장에 적힌 그대로. 예: 아파트, 다세대주택',
  floor:'실제 층을 숫자로 적어요. 지하 1층은 -1.',
  floor_band:FLOOR_HINT,
  total_floors:'건물 전체 층수예요.',
  direction:'예: 남향, 남동향',
  direction_basis:'어디를 보고 정한 방향인지 적어요. 예: 거실 창 기준',
  approved_on:'건축물대장에 있는 날짜예요.',
  move_in:'바로 들어올 수 있으면 즉시, 아니면 2027-01-31처럼 적어요.',
  parking_basis:'한 집에 몇 대인지, 건물 전체에 몇 대인지 고르세요.',
  fee:'한 달 금액이에요. 없으면 0을 적어요.',
  fee_unitemized:'이유를 맨 아래 덧붙일 말에 적어 주세요.',
  price:MONEY_EXAMPLE, deposit:`${MONEY_EXAMPLE}. 보증금이 없는 월세는 0`, rent:'예: 100 또는 100만원',
  requested_on:'전화나 문자로 허락받은 날이에요.',
  scope:'집주인이 말한 대로 고르세요.',
  co_broker_office:'그 사무소에서 광고해도 된다고 확인받은 매물만 올려 주세요.',
  checked_on:'가격이 바뀌면 다시 확인하고 날짜도 고쳐 주세요.',
  price_note:'기타를 골랐거나 관리비 내역을 모르면 꼭 적어 주세요.',
};
// What the client allowed, stored as written.
const SCOPES = ['잠실살이에만','인터넷 광고 모두','인터넷과 사무소 게시물 모두'];
const amounts = [['price','매매가(만원)'],['deposit','보증금(만원)'],['rent','월세(만원)']];
const amountKeys = {매매:['price'],전세:['deposit'],월세:['deposit','rent']};

export function officeDraft({save,allowPhotos = false,lookupRegister,asks = false} = {}) {
  const form = el('form',null,{class:'panel','aria-labelledby':'office-draft-heading'});
  const fields = new Map();
  function field(group,name,label,type='text',options) {
    const flexibleNumber = memberMoneyField(name) || ['area','parking'].includes(name);
    if (flexibleNumber) type = 'text';
    const input = options ? el('select',null,{name}) : el('input',null,{name,type});
    if (options) for (const option of options === FLOOR_CHOICES ? options : ['',...options]) {
      const [value,text] = Array.isArray(option) ? option : [option,option || '골라 주세요'];
      input.append(el('option',text,{value}));
    }
    if (type === 'number') input.step = 'any';
    if (flexibleNumber) input.inputMode = 'decimal';
    const wrap = el('label',label,type === 'checkbox' ? {class:'check-line'} : {});
    if (type === 'checkbox') wrap.prepend(input); else wrap.append(input);
    const hint = HINTS[name] ?? (name.startsWith('fee_item_') ? '예: 10 또는 10만원' : '');
    if (hint) wrap.append(el('small',hint));
    const output = memberMoneyField(name) ? el('output',null,{class:'fine'}) : null;
    if (output) wrap.append(output);
    group.append(wrap);
    fields.set(name,{input,wrap,output,label});
    return input;
  }
  function group(label,hint) {
    const box = el('fieldset'); box.append(el('legend',label));
    if (hint) box.append(el('p',hint,{class:'fine fieldset-hint'})); form.append(box); return box;
  }
  const heading = el('h2','매물 내용 적기',{id:'office-draft-heading',tabindex:'-1'});
  form.append(heading,el('p',save ? '손님에게 보여 줄 내용이에요. 대부분 건축물대장에 있으니 옆에 두고 적으면 금방 끝나요.' : '이 화면은 입력 검토용입니다. 서버에 저장하거나 게시하지 않습니다.'));
  const count = el('button',null,{type:'button',class:'button'});
  form.append(count);
  function firstMissing() {
    const otherPrice = fields.get('kind').input.value === '기타';
    const fee = fields.get('fee').input;
    const flat = fields.get('fee_basis').input.value === '정액 관리비';
    const noBreakdown = flat && fields.get('fee_unitemized').input.checked;
    const feeItems = FEE_ITEMS.map(key => fields.get(`fee_item_${key}`).input);
    const metered = fields.get('fee_basis').input.value === '사용량에 따라 부과';
    const feeInputs = FEE_ITEMS.map(key => fields.get(`fee_include_${key}`).input);
    return [...fields].flatMap(([name,{input}]) => {
      if (input.disabled) return [];
      if (metered && input === feeInputs[0] && !feeInputs.some(box => box.checked)) return [input];
      if (flat && input === feeItems[0] && readMemberNumber('fee',fee.value) >= 10 && !noBreakdown && !feeItems.some(item => item.value !== '')) return [input];
      if (name === 'price_note' && !(otherPrice || noBreakdown) || name === 'floor_band' || name === 'co_brokerage' || name.startsWith('fee_item_') || input.type === 'checkbox') return [];
      return input.value.trim() ? [] : [input];
    });
  }
  function updateCount() {
    for (const [name,{input,output}] of fields) if (output) {
      const text = input.disabled ? '' : readManwon(input.value,memberMoneyRules(name,fields.get('transaction_type').input.value)).text ?? '';
      if (output.textContent !== text) output.textContent = text;
    }
    const n = firstMissing().length;
    const text = n ? `남은 필수 칸 ${n}개` : '필수 칸을 모두 채웠어요';
    if (count.textContent !== text) count.textContent = text;
    count.disabled = !n;
  }
  count.onclick = () => {
    const input = firstMissing()[0];
    for (let parent = input?.parentElement; parent && parent !== form; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    input?.focus();
  };
  const basics = group('매물 기본 정보');
  field(basics,'title','제목');
  const tx = field(basics,'transaction_type','거래형태','text',Object.keys(amountKeys));
  const more = el('details'); more.append(el('summary','더 적기'));
  for (const [name,label,type,options] of facts) {
    const input = field(name === 'floor_band' ? more : basics,name,label,type,options);
    if (name === 'location' && lookupRegister) basics.append(mountBuildingRegister({form,address:input,lookup:lookupRegister}));
  }
  const cost = group('가격');
  for (const [name,label] of amounts) field(cost,name,label,'number');
  const mandate = group('집주인이 광고를 허락했나요?','허락받은 기록이에요. 손님에게는 보이지 않고, 나중에 확인이 필요할 때만 씁니다.');
  const role = field(mandate,'client_role','누가 허락했나요?','text',[['소유자','집주인'],['임차인','세입자'],['공동중개사무소','집주인에게 의뢰받은 다른 중개사무소']]);
  field(mandate,'requested_on','언제 허락받았나요?','date');
  field(mandate,'scope','어디까지 올려도 된다고 했나요?','text',SCOPES);
  field(mandate,'co_broker_office','그 중개사무소 이름');
  const price = group('가격은 어떻게 확인했나요?','이 내용도 손님에게는 보이지 않아요.');
  field(price,'kind','무엇을 보고 확인했나요?','text',[['의뢰인 제시','맡긴 분에게 직접 들음'],['계약서 확인','계약서'],['등기·공부 확인','등기부등본 같은 서류'],'기타']);
  field(price,'checked_on','언제 확인했나요?','date');
  field(price,'price_note','덧붙일 말');
  field(more,'co_brokerage','다른 중개사무소와 함께 중개할 수 있어요','checkbox');
  function showField(name,visible) {
    const {input,wrap} = fields.get(name);
    wrap.hidden = !visible; input.disabled = !visible;
  }
  function sync() {
    const relevant = Object.hasOwn(amountKeys,tx.value) ? amountKeys[tx.value] : [];
    for (const [name] of amounts) showField(name,relevant.includes(name));
    showField('co_broker_office',role.value === '공동중개사무소');
    const requiredNote = fields.get('kind').input.value === '기타' ||
      (fields.get('fee_basis').input.value === '정액 관리비' && fields.get('fee_unitemized').input.checked);
    const note = fields.get('price_note').wrap;
    const destination = requiredNote ? price : more;
    if (note.parentElement !== destination) destination.append(note);
    const flat = fields.get('fee_basis').input.value === '정액 관리비';
    for (const key of FEE_ITEMS) showField(`fee_item_${key}`,flat);
    showField('fee_unitemized',flat);
    const metered = fields.get('fee_basis').input.value === '사용량에 따라 부과';
    for (const key of FEE_ITEMS) showField(`fee_include_${key}`,metered);
    updateCount();
  }
  form.addEventListener('change',sync); form.addEventListener('input',updateCount); sync();
  const result = el('p',null,{role:'status'});
  const submit = el('button',save ? asks ? '승인 요청' : '매물 올리기' : '광고 표시 검토',{type:'submit',class:'button primary'});
  let photos;
  if (save && allowPhotos) {
    photos = el('input',null,{type:'file',accept:'image/jpeg,image/png,image/webp',multiple:''});
    const label = el('label','추가 사진 (최대 8장, 각 20MB)');
    label.append(photos); form.append(label);
  }
  form.append(more,submit,result);
  let existing = null;
  function load(draft) {
    existing = draft;
    form.reset();
    const initial = {floor:draft.mandate_basis.floor_actual,...draft.legal_display,...draft.mandate_basis,...draft.price_basis,
      title:draft.title,transaction_type:draft.transaction_type,price_note:draft.price_basis.note};
    delete initial.note;
    for (const [key,value] of Object.entries(initial.fee_items ?? {})) initial[`fee_item_${key}`] = value;
    fields.get('fee_unitemized').input.checked = initial.fee_unitemized === true;
    for (const key of FEE_ITEMS) fields.get(`fee_include_${key}`).input.checked = (initial.fee_includes ?? []).includes(key);
    delete initial.fee_items; delete initial.fee_unitemized; delete initial.fee_includes;
    for (const [name,value] of Object.entries(initial)) {
      if (value == null || !fields.has(name)) continue;
      const {input} = fields.get(name);
      input.value = String(value);
      if (name === 'scope' && value && input.value !== value) { // Written before the choices existed.
        input.append(el('option',value,{value}));
        input.value = value;
      }
    }
    fields.get('co_brokerage').input.checked = draft.co_brokerage;
    sync();
    heading.textContent = '매물 내용 고치기';
    submit.textContent = asks ? '승인 요청' : '수정 내용 저장';
    result.textContent = validMemberDescription(draft.description) ? '기존 사진과 설명은 유지합니다.' : '기존 설명이 1,000자를 넘어서 이 화면에서는 저장할 수 없어요. 사무소에 설명 수정을 요청해 주세요.';
    heading.focus();
  }
  form.addEventListener('submit',event => {
    event.preventDefault();
    const draft = listingDraftFromForm(new FormData(form));
    const d = draft.legal_display;
    const today = todayInSeoul();
    const invalid = (name,message) => {
      const {input,wrap} = fields.get(name);
      const details = wrap.closest('details');if (details) details.open = true;
      result.textContent = message;input.focus();
    };
    if (!validMemberTitle(draft.title)) return invalid('title','제목을 4~60자로 적어 주세요.');
    if (!validMemberDescription(existing?.description)) {
      result.textContent = '기존 설명이 1,000자를 넘어서 이 화면에서는 저장할 수 없어요. 사무소에 설명 수정을 요청해 주세요.';return;
    }
    const limits = {location:160,use:160,direction:160,direction_basis:160,scope:300,price_note:300,co_broker_office:80};
    for (const [name,{input,label}] of fields) {
      if (input.disabled) continue;
      if (limits[name] && textLength(input.value.trim()) > limits[name]) return invalid(name,`${label}: ${limits[name]}자를 넘었어요. 한도 안에서 적어 주세요.`);
      if (memberMoneyField(name) && !(name.startsWith('fee_item_') && !input.value.trim())) {
        const rules = memberMoneyRules(name,draft.transaction_type), parsed = readManwon(input.value,rules);
        if (parsed.error) return invalid(name,moneyError(parsed.error,label,rules));
      }
    }
    if (d.area === null) return invalid('area','전용면적을 0.01㎡ 이상, 소수 6자리까지 적어 주세요. 예: 84.5');
    if (d.parking === null || (d.parking_basis === '세대당' ? d.parking > 100 : !Number.isInteger(d.parking))) return invalid('parking','주차대수는 건물 전체면 정수, 세대당이면 100 이하의 숫자로 적어 주세요. 예: 10 또는 0.5');
    if (!dongOf(d.location) || /\d\s*호(?![가-힣])/.test(d.location) || !memberLegalFacts(d,draft.transaction_type)) {
      result.textContent = '빠졌거나 잘못 적은 칸이 있어요. 주소, 거래형태, 가격부터 다시 봐 주세요.'; return;
    }
    if (!hiddenFloorKnown(draft)) {
      result.textContent = '실제 층을 총층수 이하의 숫자로 적어 주세요. 층을 숨겨도 사무소 기록에는 필요해요.'; return;
    }
    if (!memberDisplayComplete(d)) {
      result.textContent = '아파트는 주소에 건물 동을 적고, 사용량에 따라 부과하는 관리비는 포함된 항목을 골라 주세요.'; return;
    }
    if (d.fee_unitemized && !draft.price_basis.note) {
      result.textContent = '관리비 내역을 알 수 없는 이유를 덧붙일 말에 적어 주세요.'; return;
    }
    if (!validListingEvidence(draft.mandate_basis,draft.price_basis,today)) {
      result.textContent = '누가 언제 광고를 허락했는지, 가격은 어떻게 확인했는지 빠진 칸이 있어요. 날짜는 오늘까지만 적을 수 있어요.'; return;
    }
    if (!save) {result.textContent = '광고 표시와 근거를 확인했습니다. 서버에 저장되지 않았습니다.'; return;}
    if (existing) {
      draft.photo_paths = [...existing.photo_paths];
      if (existing.description != null) draft.description = existing.description;
    }
    save(draft,today,result,photos ? Array.from(photos.files) : []);
  });
  function fillBlanks({tx:parsed,fields:values}, {fromRegister = false} = {}) {
    const filled = [];
    if (!tx.value && parsed && Object.hasOwn(amountKeys,parsed)) {tx.value = parsed; sync();}
    for (const [name,value] of Object.entries(values)) {
      if ((name === 'price' || name === 'deposit' || name === 'rent') && parsed !== tx.value) continue;
      const input = fields.get(name)?.input;
      if (input && !input.disabled && !input.value && (typeof value === 'string' || Number.isFinite(value))) {
        input.value = String(value);
        if (input.value) filled.push(name);
      }
    }
    sync();
    if (fromRegister) markBuildingRegisterFields(form,filled);
  }
  return {form,fillBlanks,load,submit};
}
