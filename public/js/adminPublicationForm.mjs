// Used only by the readiness-gated family admin publication pane.
import {legalFacts, tenantLabel} from '../jamsilsari/js/legalListing.mjs';
const legal = {location:'소재지(잠실동·신천동·송파동 포함)',area:'전용면적(㎡)',use:'용도',total_floors:'총층수',floor:'해당 층',move_in:'입주가능일(즉시 또는 YYYY-MM-DD)',rooms:'방 수',baths:'욕실 수',approved_on:'사용승인일',parking:'주차대수',fee:'관리비(만원)',fee_basis:'관리비 기준·포함 항목',direction:'방향',direction_basis:'방향 기준'};
const checks = {office_verified:'등록증과 신고 전화 일치 확인',landlord_consent:'집주인 동의 확인',landlord_instruction:'집주인 중개 의뢰 확인',price_confirmed:'집주인에게 가격 확인',move_in_confirmed:'집주인에게 입주일 확인'};
const evidence = {authority:'의뢰자 권한',requested_on:'의뢰일',advertising_terms:'광고 조건',visited_on:'해당 호실 방문일',visitor:'방문자',visit_scope:'확인 범위',visit_evidence:'사진 내부 참조 또는 점검 메모'};
const numeric = new Set(['area','total_floors','floor','rooms','baths','parking','fee','price','deposit','rent']);
const prices = {매매:{price:'매매 예정가(만원)'},전세:{deposit:'보증금(만원)'},월세:{deposit:'보증금(만원)',rent:'월 차임(만원)'}};
const visitKeys = ['visited_on','visitor','visit_scope','visit_evidence'];
const checkKeys = method => method === 'new_lease' ? ['landlord_instruction','price_confirmed','move_in_confirmed'] : ['sublet','assignment'].includes(method) ? ['landlord_consent'] : [];
export function publicationPayload(data,{listingId,tier,tx}) {
  const text = key => String(data.get(key) ?? '').trim();
  const method = tier === 'tenant_listed' ? text('tenant_method') : null;
  const terms = Object.fromEntries(Object.keys({...legal,...prices[tx]}).map(k=>[k,numeric.has(k) ? (text(k) === '' ? null : Number(text(k))) : text(k)]));
  const selected = ['authority','requested_on','advertising_terms',...(tier === 'site_visit' ? visitKeys : [])];
  const confirmed = ['office_verified',...checkKeys(method)];
  if (!['owner_listed','site_visit','tenant_listed'].includes(tier) || !legalFacts(terms,tx) || !['방문','전화'].includes(text('intake_channel')) ||
      selected.some(k=>!text(k) || text(k).length > 300) || !confirmed.every(k=>data.get(k)==='on') ||
      (tier === 'tenant_listed' && (!tenantLabel(method) || !['월세','전세'].includes(tx)))) return null;
  return {listing_id:listingId,tier,transaction_type:tx,intake_channel:text('intake_channel'),listing_scope:'unknown',note:null,legal_display:terms,
    verification_evidence:Object.fromEntries([...selected.map(k=>[k,text(k)]),...confirmed.map(k=>[k,true])]),tenant_method:method};
}
export function buildPublicationForm(client,context) {
  const {tier,tx} = context;
  const form = document.createElement('form'), button = document.createElement('button'), status = document.createElement('p');
  button.textContent='플랫폼 게시'; button.disabled=true; status.setAttribute('role','status');
  const field = (parent,key,label,kind='text')=>{
    const wrap=document.createElement('label'), input=document.createElement('input');
    input.name=key; input.type=kind; input.required=true;
    if (kind==='number') input.step='any'; else if(kind==='text') input.maxLength=300;
    if (key==='location') { input.pattern='.*(잠실|신천|송파)동([^가-힣].*)?'; input.title='잠실동, 신천동, 송파동 중 하나를 넣어 주세요. 예: 서울 송파구 잠실동 40'; }
    wrap.append(label,input); parent.append(wrap);
  };
  const select = (name,label,values)=>{
    const wrap=document.createElement('label'), node=document.createElement('select'); node.name=name; node.required=true;
    node.add(new Option('선택','')); for(const [key,title] of values) node.add(new Option(title,key));
    wrap.append(label,node); form.append(wrap); return node;
  };
  const heading = text => { const node=document.createElement('h4'); node.className='pf-form-group'; node.textContent=text; form.append(node); };
  const legalField = key => field(form,key,{...legal,...prices[tx]}[key],numeric.has(key)?'number':key==='approved_on'?'date':'text');
  heading('기본 정보');
  for(const key of ['location','area','use','floor','total_floors','rooms','baths','direction','direction_basis','approved_on','parking','move_in']) legalField(key);
  heading('가격·관리비');
  for(const key of [...Object.keys(prices[tx]),'fee','fee_basis']) legalField(key);
  heading('의뢰·확인 기록');
  select('intake_channel','의뢰 연락 경로',[['방문','방문'],['전화','전화']]);
  for(const [key,label] of Object.entries(evidence)) if (tier==='site_visit' || !visitKeys.includes(key)) field(form,key,label,key.endsWith('_on')?'date':'text');
  field(form,'office_verified',checks.office_verified,'checkbox');
  const methodFields=document.createElement('div');
  if(tier==='tenant_listed') {
    const mode=select('tenant_method','세입자 의뢰 거래 방식',['sublet','assignment','new_lease'].map(key=>[key,tenantLabel(key)[0]]));
    mode.addEventListener('change',()=>{methodFields.replaceChildren(); for(const key of checkKeys(mode.value)) field(methodFields,key,checks[key],'checkbox');});
  }
  form.append(methodFields,button,status);
  let pending=false;
  const payload=()=>publicationPayload(new FormData(form),context);
  const update=()=>{button.disabled=pending || !form.checkValidity() || !payload();};
  form.addEventListener('input',update); form.addEventListener('change',update);
  form.addEventListener('submit',async event=>{
    event.preventDefault(); const data=payload(); if(pending || !data || !form.checkValidity()) return;
    pending=true; update(); status.textContent='확인 중';
    try {
      const {data:id,error}=await client.rpc('admin_record_listing_verification',data);
      if(error || !id) throw new Error('publication failed');
      status.textContent='플랫폼 게시 기록을 저장했습니다.';
      context.onSaved?.();
    } catch {status.textContent='게시하지 못했습니다. 필수 표시와 확인 기록을 확인해 주세요.';}
    finally {pending=false; update();}
  });
  return form;
}
