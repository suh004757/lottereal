import {el,link,listingLink} from './shared.mjs';
import {SAFE_CONTACT_PHONE,SAFE_CONTACT_TEL} from '../../js/utils/contactPhone.mjs';
import {BROKER_FEE,STAMP_NOTE,memberLegalFacts,dongOf} from './legalListing.mjs';
import {MEMBER_INQUIRY_ROUTING_ENABLED} from './config.mjs';
import {safeImageUrl} from '../../js/publicRenderSecurity.mjs';
import {factLine,money} from './complexData.mjs';
import {gallery,detailActions,photoFirst} from './detailTools.mjs';
import {listingShare,shareButton} from './publicShare.mjs';

export function memberInquiryRoute(coBrokerage, enabled = MEMBER_INQUIRY_ROUTING_ENABLED) {
  return enabled === true && coBrokerage === true ? 'operator' : 'office';
}

export function publicMemberRow(row) {
  const legal = memberLegalFacts(row?.legal_display,row?.transaction_type);
  const dong = dongOf(row?.legal_display?.location);
  if (!legal || !dong || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id) || !/^0\d{1,2}-\d{3,4}-\d{4}$/.test(row.registered_phone) || ![row.title,row.office_name,row.office_address,row.registration_no,row.representative].every(v => typeof v === 'string' && v.trim()) || !Number.isFinite(Date.parse(row.last_confirmed_at))) return null;
  return {...row,legal,dong};
}

const priceOf = row => row.transaction_type === '매매' ? money(row.legal_display.price) : row.transaction_type === '전세' ? money(row.legal_display.deposit) : row.legal.find(([key]) => key === '거래예정가격')[1];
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
  const [image] = (Array.isArray(row.images) ? row.images : []).map(safeImageUrl).filter(Boolean);
  const photo = el('figure',null,{class:`card-photo${image ? '' : ' none'}`});
  if (image) photo.append(el('img',null,{src:image,alt:'',loading:'lazy',decoding:'async',referrerpolicy:'no-referrer'}));
  else photo.append(el('span',row.dong));
  const body = el('div',null,{class:'card-body'});
  const title = el('h2');
  title.append(link(row.title,`${listingLink(row.id)}&source=member`));
  const tags = el('ul',null,{class:'tags'});
  tags.append(el('li',`광고주 ${row.office_name}`,{class:'tag'}));
  const visited = validDate(row.operator_visited_on);
  if (visited) tags.append(el('li',`${visited} 롯데부동산 현장방문`,{class:'tag only'}));
  body.append(kindLine(row),title,el('p',priceOf(row),{class:'price'}),el('p',factLine(row).join(' · '),{class:'fine'}),confirmedLine(row),tags,
    el('p',[row.office_name,`개업공인중개사 ${row.representative}`,`등록번호 ${row.registration_no}`,row.office_address,row.registered_phone].join(' · '),{class:'fine office-line'}));
  article.append(photo,body);
  return article;
}

export function memberPublicDetail(target,row,reportListing,extra = {}) {
  const top = el('div',null,{class:'detail-top'}), summary = el('div');
  const share = listingShare({id:row.id,member:true,complex:extra.complex,type:row.transaction_type,price:priceOf(row),
    dong:row.dong,area:row.legal_display.area,images:row.images,confirmed:row.last_confirmed_at},location.href);
  const kind = kindLine(row), price = el('p',priceOf(row),{class:'price'}), sharing = shareButton(share);
  summary.append(kind,price,el('p',factLine(row).join(' · ')),confirmedLine(row),el('p',STAMP_NOTE,{class:'stamp-note'}),sharing);
  summary.append(el('p','운영 잠실살이(롯데부동산)',{class:'fine'}));
  top.append(summary);
  const section = el('section',null,{class:'panel contact-slip'});
  const visited = validDate(row.operator_visited_on);
  const memberVisit = validDate(row.member_visited_on);
  const phone = `tel:${row.registered_phone.replaceAll('-','')}`;
  const operator = memberInquiryRoute(row.co_brokerage) === 'operator';
  const roles = el('dl',null,{class:'contact-roles'});
  const role = (name,value,extra) => {
    const line = el('div'), cell = el('dd',value);
    if (extra) cell.append(extra);
    line.append(el('dt',name),cell); roles.append(line);
  };
  role('광고주',row.office_name);
  role('광고주 전화 (등록관청 신고)',null,el('a',row.registered_phone,{href:phone,class:'member-registered-phone'}));
  role('이 문의를 받는 곳',operator ? '롯데부동산' : row.office_name);
  if (operator) role('공동중개가 성립할 경우 예상 담당',`임차(매수) 측 롯데부동산, 임대(매도) 측 ${row.office_name}`);
  section.append(el('h2','광고주와 문의'),roles);
  const advertiser = el('div',null,{class:'contact-disclosure'});
  for (const line of [`개업공인중개사 ${row.representative}`,`중개사무소등록번호 ${row.registration_no}`,row.office_address]) advertiser.append(el('p',line));
  section.append(advertiser);
  if (operator) section.append(el('p','공동중개는 아직 정해지지 않았습니다. 이 화면은 손님 연락처를 광고주에게 전달하지 않으며, 광고주에게 직접 전화하셔도 됩니다.',{class:'fine'}));
  const actions = el('div',null,{class:'actions'});
  actions.append(operator ? link('롯데부동산에 공동중개 문의',SAFE_CONTACT_TEL,'button primary') : link('광고주 사무소 직접 문의',phone,'button primary'),link(`롯데부동산에 신고 전화 ${SAFE_CONTACT_PHONE}`,SAFE_CONTACT_TEL,'button'));
  section.append(actions,el('p',BROKER_FEE,{class:'fine'}));
  const inquiryActions = extra.favorite && detailActions(operator ? SAFE_CONTACT_TEL : phone,extra.favorite);
  if (inquiryActions) section.append(inquiryActions);
  if (['매매','전세'].includes(row.transaction_type)) section.append(link('중개보수 계산기','../brokerage-fee-calculator.html','button'));
  const facts = el('dl');
  for (const [name,value] of row.legal) {
    const fact = el('div'); fact.append(el('dt',name),el('dd',value)); facts.append(fact);
  }
  const info = el('section',null,{class:'legal-info'}); info.append(el('h2','매물 정보'),facts);
  const report = el('details'); report.append(el('summary','매물 신고'));
  const form = el('form',null,{class:'form-stack'});
  const select = el('select',null,{required:''});
  select.append(el('option','신고 사유를 골라 주세요',{value:'',disabled:'',selected:''}));
  for (const value of ['거래완료','허위·과장','연락 안 됨','기타']) select.append(el('option',value,{value}));
  const label = el('label','신고 사유'); label.append(select);
  const submit = el('button','신고 접수',{type:'submit',class:'button'});
  const result = el('p',null,{role:'status'});
  let sent = false;
  form.append(label,submit,result); report.append(form);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (sent || !select.value) return;
    sent = true; submit.disabled = true;
    result.textContent = '접수 중입니다.';
    try { await reportListing(row.id,select.value); result.textContent = '신고를 접수했습니다. 직원이 확인하겠습니다.'; }
    catch (error) {
      const rejected = ['22023','P0001','42501','55000','PGRST202','42883'].includes(error?.code);
      if (rejected) {
        sent = false;submit.disabled = false;
        result.textContent = error.code === 'P0001' ? '지금은 신고 횟수 한도에 도달했어요. 나중에 다시 보내거나 전화해 주세요.' : '신고가 접수되지 않았어요. 사유를 확인하고 다시 보내거나 전화해 주세요.';
      } else result.textContent = '접수 여부를 확인하지 못했습니다. 다시 제출하기 전에 신고 전화로 확인해 주세요.';
    }
  });
  const visits = el('section',null,{class:'legal-info visits'}), visitList = el('dl');
  for (const [who,when,scope] of [['롯데부동산 현장방문',visited,row.operator_visit_scope],['회원 사무소 방문 확인',memberVisit,row.member_visit_scope]]) {
    const line = el('div');
    line.append(el('dt',who),el('dd',when ? `${when}${scope ? `, ${scope}` : ''}` : '기록 없음'));
    visitList.append(line);
  }
  visits.append(el('h2','현장 방문 기록'),visitList,el('p','누가 언제 가서 무엇을 봤는지만 적습니다. 거래 가능 여부나 권리관계를 보증하지 않습니다.',{class:'stamp-note'}));
  const layout = el('div',null,{class:'detail-layout'}), main = el('div'), aside = el('aside',null,{'aria-label':'광고주와 문의'});
  const photo = gallery(row.images);
  main.append(photo,info,visits,report); aside.append(section);
  if (extra.comparison) aside.append(extra.comparison);
  layout.append(main,aside);
  target.append(top,layout);
  if (inquiryActions) photoFirst({top,media:main,photo,sharing,fav:extra.favorite,actions:inquiryActions,
    placeSummary:phoneLayout => phoneLayout ? kind.before(price) : kind.after(price)});
  return report;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) return null;
  return value.replaceAll('-','.');
}
