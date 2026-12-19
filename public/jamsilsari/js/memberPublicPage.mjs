import {el,link,listingLink} from './shared.mjs';
import {SAFE_CONTACT_PHONE,SAFE_CONTACT_TEL} from '../../js/utils/contactPhone.mjs';
import {BROKER_FEE,legalFacts,dongOf} from './legalListing.mjs';
import {MEMBER_INQUIRY_ROUTING_ENABLED} from './config.mjs';

export function memberInquiryRoute(coBrokerage, enabled = MEMBER_INQUIRY_ROUTING_ENABLED) {
  return enabled === true && coBrokerage === true ? 'operator' : 'office';
}

export function publicMemberRow(row) {
  const legal = legalFacts(row?.legal_display,row?.transaction_type);
  const dong = dongOf(row?.legal_display?.location);
  if (!legal || !dong || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id) || !/^0\d{1,2}-\d{3,4}-\d{4}$/.test(row.registered_phone) || ![row.title,row.office_name,row.office_address,row.registration_no,row.representative].every(v => typeof v === 'string' && v.trim()) || !Number.isFinite(Date.parse(row.last_confirmed_at))) return null;
  return {...row,legal,dong};
}

const priceOf = row => row.legal.find(([key]) => key === '거래예정가격')[1];
const confirmedOn = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric'});
function kindLine(row) {
  const line = el('p',null,{class:'card-kind'});
  line.append(el('strong',row.transaction_type),el('span',row.dong));
  return line;
}
function confirmedLine(row) {
  const line = el('p','광고주 마지막 확인 ',{class:'checked'});
  line.append(el('time',confirmedOn.format(new Date(row.last_confirmed_at)),{datetime:row.last_confirmed_at}));
  return line;
}

export function memberPublicCard(row) {
  const article = el('article',null,{class:'card'});
  const photo = el('figure',null,{class:'card-photo none'});
  photo.append(el('span',row.dong));
  const body = el('div',null,{class:'card-body'});
  const title = el('h2');
  title.append(link(row.title,`${listingLink(row.id)}&source=member`));
  const tags = el('ul',null,{class:'tags'});
  tags.append(el('li',`광고주 ${row.office_name}`,{class:'tag'}));
  const visited = validDate(row.operator_visited_on);
  if (visited) tags.append(el('li',`${visited} 롯데부동산 현장방문`,{class:'tag only'}));
  body.append(kindLine(row),title,el('p',priceOf(row),{class:'price'}),confirmedLine(row),tags);
  article.append(photo,body);
  return article;
}

export function memberPublicDetail(target,row,reportListing) {
  const top = el('div',null,{class:'detail-top'}), summary = el('div');
  summary.append(kindLine(row),el('p',priceOf(row),{class:'price'}),confirmedLine(row));
  top.append(summary);
  const section = el('section',null,{class:'panel contact-slip'});
  const visited = validDate(row.operator_visited_on);
  const memberVisit = validDate(row.member_visited_on);
  section.append(el('h2','광고주와 문의'),el('p','운영: 롯데부동산'),el('p',`광고·임대(매도) 측 담당: ${row.office_name}`));
  const advertiser = el('div',null,{class:'contact-disclosure'});
  for (const line of [`광고주: ${row.office_name}`,`대표 ${row.representative}`,`중개사무소등록번호 ${row.registration_no}`,row.office_address]) advertiser.append(el('p',line));
  section.append(advertiser);
  const phone = `tel:${row.registered_phone.replaceAll('-','')}`;
  const registered = el('p','등록관청 신고 전화: ');
  registered.append(el('a',row.registered_phone,{href:phone,class:'member-registered-phone'}));
  section.append(registered,el('p',visited ? `${visited} 롯데부동산 현장방문` : '롯데부동산 현장방문: 아직'));
  if (memberVisit) section.append(el('p',`${memberVisit} 회원 사무소 방문 확인`));
  section.append(el('p','방문 표시는 누가 언제 현장을 확인했는지 알려 줍니다.'));
  const operator = memberInquiryRoute(row.co_brokerage) === 'operator';
  if (MEMBER_INQUIRY_ROUTING_ENABLED) {
    section.append(el('p',operator ? '문의 최초 접수: 롯데부동산 · 공동중개 성립 시 임차(매수) 측 담당: 롯데부동산' : '문의 접수: 광고주 사무소'));
    if (operator) section.append(el('p','이 화면은 고객 연락처를 회원 사무소에 전달하지 않습니다.'));
  }
  const actions = el('div',null,{class:'actions'});
  actions.append(operator ? link('롯데부동산에 공동중개 문의',SAFE_CONTACT_TEL,'button primary') : link('광고주 사무소 직접 문의',phone,'button primary'),link(`롯데부동산에 신고 전화 ${SAFE_CONTACT_PHONE}`,SAFE_CONTACT_TEL,'button'));
  section.append(actions,el('p',BROKER_FEE,{class:'fine'}));
  const facts = el('dl');
  for (const [name,value] of row.legal) {
    const fact = el('div'); fact.append(el('dt',name),el('dd',value)); facts.append(fact);
  }
  const info = el('section',null,{class:'legal-info'}); info.append(el('h2','매물 정보'),facts);
  const report = el('details'); report.append(el('summary','매물 신고'));
  const form = el('form',null,{class:'form-stack'});
  const select = el('select');
  for (const value of ['거래완료','허위·과장','연락 안 됨','기타']) select.append(el('option',value,{value}));
  const label = el('label','신고 사유'); label.append(select);
  const submit = el('button','신고 접수',{type:'submit',class:'button'});
  const result = el('p',null,{role:'status'});
  let sent = false;
  form.append(label,submit,result); report.append(form);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (sent) return;
    sent = true; submit.disabled = true;
    result.textContent = '접수 중입니다.';
    try { await reportListing(row.id,select.value); result.textContent = '신고를 접수했습니다.'; }
    catch { result.textContent = '접수 여부를 확인하지 못했습니다. 다시 제출하기 전에 신고 전화로 확인해 주세요.'; }
  });
  const layout = el('div',null,{class:'detail-layout'}), main = el('div'), aside = el('aside',null,{'aria-label':'광고주와 문의'});
  main.append(info,report); aside.append(section); layout.append(main,aside);
  target.append(top,layout);
  return report;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) return null;
  return value.replaceAll('-','.');
}
