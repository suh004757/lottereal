// Used only by the readiness-gated family admin publication pane.
import {FEE_BASES, FEE_ITEMS, FLOOR_BANDS, FLOOR_CHOICES, FLOOR_HINT, LOT, PARKING_BASES, floorValid, legalFacts, memberLegalFacts, tenantLabel} from '../jamsilsari/js/legalListing.mjs';
import {saveResultUnknown} from './adminBoard.mjs';
const writing = new Set(), unconfirmed = new Map();
// JSONB does not preserve object key order.
const sameValues = (a,b) => a === b || (a != null && b != null && typeof a === 'object' && typeof b === 'object' &&
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b,key) && sameValues(a[key],b[key])));
const matchesPublication = (row,data) => Object.keys(data).every(key => sameValues(row[key],data[key]));
const legal = {location:'소재지(지번·동까지, 호수 제외. 예: 서울 송파구 잠실동 40, 101동)',area:'전용면적(㎡)',use:'용도',total_floors:'총층수',floor:'해당 층',move_in:'입주가능일(즉시 또는 YYYY-MM-DD)',rooms:'방 수',baths:'욕실 수',approved_on:'사용승인일',parking:'주차대수',fee:'관리비(만원)',fee_basis:'관리비 부과 방식',direction:'방향',direction_basis:'방향 기준'};
const checks = {office_verified:'등록증과 신고 전화 일치 확인',landlord_consent:'집주인 동의 확인',landlord_instruction:'집주인 중개 의뢰 확인',price_confirmed:'집주인에게 가격 확인',move_in_confirmed:'집주인에게 입주일 확인'};
const evidence = {authority:'의뢰자 권한',requested_on:'의뢰일',advertising_terms:'광고 조건',visited_on:'해당 호실 방문일',visitor:'방문자',visit_scope:'확인 범위',visit_evidence:'사진 내부 참조 또는 점검 메모'};
const numeric = new Set(['area','total_floors','floor','rooms','baths','parking','fee','price','deposit','rent']);
const prices = {매매:{price:'매매 예정가(만원)'},전세:{deposit:'보증금(만원)'},월세:{deposit:'보증금(만원)',rent:'월 차임(만원)'}};
const visitKeys = ['visited_on','visitor','visit_scope','visit_evidence'];
const checkKeys = method => method === 'new_lease' ? ['landlord_instruction','price_confirmed','move_in_confirmed'] : ['sublet','assignment'].includes(method) ? ['landlord_consent'] : [];

const validDate = value => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const textOf = (data,key) => String(data.get(key) ?? '').trim();

const floorOf = data => textOf(data,'floor') === '' ? null : Number(textOf(data,'floor'));

function publicationTerms(data,tx,ownFields) {
  const terms = Object.fromEntries(Object.keys({...legal,...prices[tx]}).map(key => [key,numeric.has(key) ? (textOf(data,key) === '' ? null : Number(textOf(data,key))) : textOf(data,key)]));
  if (!ownFields) return terms;
  terms.parking_basis = textOf(data,'parking_basis');
  if (textOf(data,'floor_band')) { delete terms.floor; terms.floor_band = textOf(data,'floor_band'); }
  if (terms.fee_basis === '관리비 없음') terms.fee = 0;
  if (terms.fee_basis === '정액 관리비') {
    const items = FEE_ITEMS.map(key => [key,textOf(data,`fee_item_${key}`)]).filter(([,value]) => value)
      .map(([key,value]) => [key,/^\d+(?:\.\d+)?$/.test(value) ? Number(value) : null]);
    if (items.length) terms.fee_items = Object.fromEntries(items);
    if (data.get('fee_unitemized') === 'on') terms.fee_unitemized = true;
  }
  return terms;
}

export function publicationFieldErrors(data,{tier,tx,ownFields=false}) {
  const errors = {};
  const terms = publicationTerms(data,tx,ownFields);
  const requiredText = ['location','use','direction','direction_basis'];
  for (const key of requiredText) {
    if (!terms[key]) errors[key] = '이 칸을 채워 주세요.';
    else if (terms[key].length > 160) errors[key] = '160자 이내로 적어 주세요.';
  }
  if (terms.location && !LOT.test(terms.location)) errors.location = '동 이름과 지번까지 적고 호수는 빼 주세요.';
  const finite = (key,min=0) => Number.isFinite(terms[key]) && terms[key] >= min;
  for (const [key,min] of [['area',0.01],['rooms',0],['baths',0],['parking',0],['fee',0]]) if (!finite(key,min)) errors[key] = '0 이상의 올바른 숫자를 적어 주세요.';
  if (!Number.isInteger(terms.total_floors) || terms.total_floors < 1 || terms.total_floors > 500) errors.total_floors = '1~500 사이의 총층수를 적어 주세요.';
  const floor = floorOf(data);
  if (!floorValid(floor)) errors.floor = '해당 층을 올바른 정수로 적어 주세요.';
  else if (!floorValid(floor,terms.total_floors)) errors.floor = '해당 층은 총층수보다 클 수 없습니다.';
  if (!(terms.move_in === '즉시' || validDate(terms.move_in))) errors.move_in = '즉시 또는 올바른 날짜를 선택해 주세요.';
  if (!validDate(terms.approved_on)) errors.approved_on = '올바른 사용승인일을 선택해 주세요.';
  if (ownFields && !FLOOR_BANDS.includes(terms.floor_band) && terms.floor_band) errors.floor_band = '층 구분을 다시 선택해 주세요.';
  if (ownFields && !PARKING_BASES.includes(terms.parking_basis)) errors.parking_basis = '주차 기준을 선택해 주세요.';
  if (ownFields && !FEE_BASES.includes(terms.fee_basis)) errors.fee_basis = '관리비 부과 방식을 선택해 주세요.';
  if (ownFields && terms.fee_basis === '정액 관리비' && finite('fee')) {
    const entries = Object.entries(terms.fee_items || {});
    if (entries.some(([,value]) => !Number.isFinite(value) || value < 0)) errors.fee = '비목별 금액을 올바르게 적어 주세요.';
    const sum = entries.reduce((total,[,value]) => total + (Number.isFinite(value) ? value : 0),0);
    // 일부 비목만 알면 나머지는 손님 화면에 '비목 미확인'으로 표시된다(memberLegalFacts와 같은 규칙).
    if (sum - terms.fee > 0.0001) errors.fee = `비목 합계 ${Math.round(sum * 10000) / 10000}만원이 관리비 ${terms.fee}만원보다 큽니다.`;
    if (entries.length && terms.fee_unitemized) errors.fee_unitemized = '비목별 금액을 적었다면 확인할 수 없음 표시를 지워 주세요.';
    if (!entries.length && terms.fee >= 10 && terms.fee_unitemized !== true) errors.fee_unitemized = '비목별 금액을 적거나 확인할 수 없음을 체크해 주세요.';
  }
  if (ownFields && terms.fee === 0 && ['정액 관리비','사용량에 따라 부과'].includes(terms.fee_basis)) errors.fee = '관리비가 0이면 부과 방식을 관리비 없음으로 골라 주세요.';
  if (ownFields && terms.parking_basis === '건축물대장상 총' && finite('parking') && !Number.isInteger(terms.parking)) errors.parking = '총 주차대수는 정수로 적어 주세요.';
  for (const key of ['rooms','baths']) if (finite(key) && !Number.isInteger(terms[key])) errors[key] = '정수로 적어 주세요.';
  const selected = ['authority','requested_on','advertising_terms',...(tier === 'site_visit' ? visitKeys : [])];
  for (const key of selected) {
    const value = textOf(data,key);
    if (!value) errors[key] = '이 칸을 채워 주세요.';
    else if (value.length > 300) errors[key] = '300자 이내로 적어 주세요.';
  }
  if (!['방문','전화'].includes(textOf(data,'intake_channel'))) errors.intake_channel = '의뢰 연락 경로를 선택해 주세요.';
  const method = tier === 'tenant_listed' ? textOf(data,'tenant_method') : null;
  for (const key of ['office_verified',...checkKeys(method)]) if (data.get(key) !== 'on') errors[key] = '이 내용을 확인해 주세요.';
  if (tier === 'tenant_listed' && (!tenantLabel(method) || !['월세','전세'].includes(tx))) errors.tenant_method = '세입자 의뢰 거래 방식을 확인해 주세요.';
  return errors;
}

export function publicationPayload(data,{listingId,tier,tx,ownFields=false}) {
  const text = key => textOf(data,key);
  const method = tier === 'tenant_listed' ? text('tenant_method') : null;
  const terms = publicationTerms(data,tx,ownFields);
  const selected = ['authority','requested_on','advertising_terms',...(tier === 'site_visit' ? visitKeys : [])];
  const confirmed = ['office_verified',...checkKeys(method)];
  const hidden = terms.floor_band ? {floor_actual:floorOf(data)} : {}; // Private: buyers see only the band.
  if (terms.floor_band && !floorValid(hidden.floor_actual,terms.total_floors)) return null;
  if (!['owner_listed','site_visit','tenant_listed'].includes(tier) || !(ownFields ? memberLegalFacts(terms,tx) : legalFacts(terms,tx)) || !['방문','전화'].includes(text('intake_channel')) ||
      selected.some(k=>!text(k) || text(k).length > 300) || !confirmed.every(k=>data.get(k)==='on') ||
      (tier === 'tenant_listed' && (!tenantLabel(method) || !['월세','전세'].includes(tx)))) return null;
  return {listing_id:listingId,tier,transaction_type:tx,intake_channel:text('intake_channel'),listing_scope:'unknown',note:null,legal_display:terms,
    verification_evidence:{...Object.fromEntries([...selected.map(k=>[k,text(k)]),...confirmed.map(k=>[k,true])]),...hidden},tenant_method:method};
}
export function buildPublicationForm(client,context) {
  const {tier,tx,ownFields=false} = context;
  const form = document.createElement('form'), button = document.createElement('button'), status = document.createElement('p');
  form.dataset.publicationForm = '';
  button.textContent='잠실살이에 올리기'; button.disabled=true; status.setAttribute('role','status');
  const field = (parent,key,label,kind='text',required=true)=>{
    const wrap=document.createElement('label'), input=document.createElement('input');
    input.name=key; input.type=kind; input.required=required;
    if (kind==='number') input.step='any'; else if(kind==='text') input.maxLength=300;
    if (key==='location') { input.pattern='.*[가-힣]+[0-9]{0,2}동\\s+(산\\s*)?[0-9]+(-[0-9]+)?([^0-9].*)?'; input.title='동 이름과 지번을 넣고 호수는 빼 주세요. 예: 서울 송파구 잠실동 40'; }
    wrap.append(label,input); parent.append(wrap); return input;
  };
  const select = (parent,name,label,values,entries=false)=>{
    const wrap=document.createElement('label'), node=document.createElement('select'); node.name=name; node.required=true;
    node.add(new Option('선택','')); for(const value of values) node.add(new Option(entries ? value[1] : value,entries ? value[0] : value));
    wrap.append(label,node); parent.append(wrap); return node;
  };
  const heading = text => { const node=document.createElement('h4'); node.className='pf-form-group'; node.textContent=text; form.append(node); };
  const legalField = (parent,key) => field(parent,key,{...legal,...prices[tx]}[key],numeric.has(key)?'number':key==='approved_on'?'date':'text');
  heading('기본 정보');
  for(const key of ['location','area','use']) legalField(form,key);
  legalField(form,'floor');
  if(ownFields) {
    const band=select(form,'floor_band','손님에게 층을 어떻게 보여줄까요?',FLOOR_CHOICES.slice(1),true);
    band.required=false; band.options[0].textContent=FLOOR_CHOICES[0][1]; band.title=FLOOR_HINT;
  }
  for(const key of ['total_floors','rooms','baths','direction','direction_basis','approved_on','parking']) legalField(form,key);
  if(ownFields) select(form,'parking_basis','주차대수 기준',PARKING_BASES);
  legalField(form,'move_in');
  heading('가격·관리비');
  for(const key of [...Object.keys(prices[tx]),'fee']) legalField(form,key);
  if(ownFields) {
    const feeBasis=select(form,'fee_basis','관리비 부과 방식',FEE_BASES), feeFields=document.createElement('div');
    const syncFee=()=>{feeFields.replaceChildren(); if(feeBasis.value==='정액 관리비') {
      for(const key of FEE_ITEMS) field(feeFields,`fee_item_${key}`,`관리비 중 ${key} (만원, 확인된 금액만)`,'number',false);
      field(feeFields,'fee_unitemized','비목별 금액을 확인할 수 없음 (사유를 광고 조건에 적기)','checkbox',false);
    }};
    feeBasis.addEventListener('change',syncFee); syncFee(); form.append(feeFields);
  } else legalField(form,'fee_basis');
  heading('의뢰·확인 기록');
  select(form,'intake_channel','의뢰 연락 경로',[['방문','방문'],['전화','전화']],true);
  for(const [key,label] of Object.entries(evidence)) if (tier==='site_visit' || !visitKeys.includes(key)) field(form,key,label,key.endsWith('_on')?'date':'text');
  field(form,'office_verified',checks.office_verified,'checkbox');
  const methodFields=document.createElement('div');
  if(tier==='tenant_listed') {
    const mode=select(form,'tenant_method','세입자 의뢰 거래 방식',['sublet','assignment','new_lease'].map(key=>[key,tenantLabel(key)[0]]),true);
    mode.addEventListener('change',()=>{methodFields.replaceChildren(); for(const key of checkKeys(mode.value)) field(methodFields,key,checks[key],'checkbox');});
  }
  form.append(methodFields,button,status);
  let pending=false, completed;
  const {listingId} = context;
  const payload=()=>publicationPayload(new FormData(form),context);
  const update=()=>{
    const data = payload();
    button.disabled=pending || !form.checkValidity() || !data || sameValues(completed,data);
  };
  async function history() {
    const {data,error} = await client.rpc('admin_list_listing_verifications',{listing_id:listingId});
    if (error || !Array.isArray(data)) throw error || new Error('Unknown publication history');
    return data;
  }
  form.addEventListener('input',update); form.addEventListener('change',update);
  form.addEventListener('submit',async event=>{
    event.preventDefault(); const data=payload(); if(pending || !data || !form.checkValidity() || sameValues(completed,data)) return;
    if (writing.has(listingId)) {status.textContent='앞서 누른 게시 결과를 확인 중입니다. 잠시 후 다시 눌러 주세요.'; return;}
    const url = location.href;
    const current = () => form.isConnected && location.href === url && form.getClientRects().length > 0;
    const say = words => {if (current()) status.textContent=words;};
    const unknown = '게시됐는지 확인하지 못했습니다. 다시 누르면 기록부터 확인합니다.';
    const failed = '게시하지 못했습니다. 입력한 내용을 확인하고 다시 눌러 주세요.';
    const complete = saved => {
      completed = saved;
      if (!current()) return;
      if (!sameValues(saved,payload())) {say('앞서 입력한 내용으로 올렸습니다. 지금 적은 내용은 그대로 남겼습니다.'); return;}
      say('잠실살이에 올렸습니다.');
      // The parent reloads every card; keep any other open form on screen.
      const otherOpen = [...document.querySelectorAll('form[data-publication-form]')].some(other => other !== form && other.getClientRects().length > 0);
      if (!otherOpen) context.onSaved?.();
    };
    pending=true; writing.add(listingId); update(); say('게시하는 중입니다.');
    try {
      let before;
      try {before = await history();}
      catch {say(unconfirmed.has(listingId) ? unknown : '게시 기록을 불러오지 못했습니다. 입력한 내용은 그대로입니다. 다시 눌러 주세요.'); return;}
      const prior = unconfirmed.get(listingId);
      if (prior) {
        unconfirmed.delete(listingId);
        if (before.some(row => !prior.ids.has(row.id) && matchesPublication(row,prior.data))) {complete(prior.data); return;}
      }
      if (!current() || !sameValues(data,payload())) return;
      const entry = {data,ids:new Set(before.map(row=>row.id))};
      try {
        const {data:id,error}=await client.rpc('admin_record_listing_verification',data);
        if(error) throw error;
        if(!id) throw Object.assign(new Error('Missing publication result'),{code:''});
      } catch (error) {
        if (!saveResultUnknown(error)) {say(failed); return;}
        unconfirmed.set(listingId,entry);
        let after;
        try {after = await history();} catch {say(unknown); return;}
        if (!after.some(row=>!entry.ids.has(row.id) && matchesPublication(row,data))) {say(unknown); return;}
        unconfirmed.delete(listingId);
      }
      complete(data);
    } finally {writing.delete(listingId); pending=false; update();}
  });
  return form;
}
