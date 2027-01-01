import {el,link,failureCallAfter,requireResult} from './shared.mjs';
import {inquiryLink,myInquiries,rememberInquiry} from './inquiryThread.mjs';
import {buildInquiryAnalyticsEvent,buildInquiryPayload} from '../../js/inquiryMvp.js';

const QUESTIONS = ['지금도 볼 수 있나요?','언제 들어갈 수 있나요?','관리비가 얼마인가요?','가격을 조정할 수 있나요?'];

export function askPayload({listing,chosen,text,phone,consent}) {
  const payload = buildInquiryPayload({
    inquiryType:'listing',sourceChannel:'platform',externalListingRef:listing.number || '',callbackTime:'anytime',
    phone,message:[...chosen,text].filter(Boolean).join(' '),privacyConsent:consent,
  });
  payload.listingId = listing.id;
  payload.listingTitle = [listing.title,listing.number && `매물번호 ${listing.number}`].filter(Boolean).join(', ').slice(0,160);
  payload.metadata.entry_surface = 'jamsilsari-listing';
  return payload;
}

export const askArguments = payload => ({
  p_listing_id:payload.listingId,p_listing_title:payload.listingTitle,p_phone:payload.phone,
  p_message:payload.message,p_metadata:payload.metadata,
});
// The same short form on a home's page and on 문의하기: a question, a phone number, one consent.
// build turns what was typed into a payload, send stores it and returns the private token.
export function askFields({questions = [],build,send,done}) {
  const form = el('form',null,{class:'visit-form',novalidate:''});
  const chips = el('fieldset');
  const choices = el('div',null,{class:'visit-chips'});
  for (const question of questions) {
    const label = el('label');
    label.append(el('input',null,{type:'checkbox',name:'question',value:question}),el('span',question));
    choices.append(label);
  }
  chips.append(el('legend','무엇이 궁금하세요? (선택)'),choices);
  const text = el('label',questions.length ? '직접 적기 (선택)' : '무엇이 궁금하세요?');
  text.append(el('textarea',null,{name:'message',rows:questions.length ? '2' : '4'}));
  const phone = el('label','전화번호 (필수)');
  phone.append(el('input',null,{name:'phone',type:'tel',autocomplete:'tel',placeholder:'010-0000-0000',required:''}));
  const consent = el('label',null,{class:'check visit-consent'});
  consent.append(el('input',null,{name:'privacy',type:'checkbox',required:''}),el('span','문의 확인과 회신을 위한 개인정보 수집·이용에 동의해요. (필수)'));
  const terms = el('details');
  const more = el('p','롯데공인중개사사무소가 문의 확인과 회신을 위해 전화번호, 문의한 매물 정보, 궁금한 내용, 동의 기록을 받아 1년 동안 보관해요. 동의하지 않아도 전화로 문의할 수 있어요. ');
  more.append(link('개인정보처리방침','../privacy.html'));
  terms.append(el('summary','개인정보 수집·이용 자세히'),more);
  const notice = el('p',null,{role:'alert',tabindex:'-1'});
  const submit = el('button','문의 남기기',{type:'submit',class:'button primary'});
  form.append(...(questions.length ? [chips] : []),text,phone,consent,terms,notice,submit);
  const failureCall = failureCallAfter(notice);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (submit.disabled) return;
    notice.textContent = '';failureCall.hidden = true;
    const fields = form.elements;
    let payload;
    try {
      payload = build({phone:fields.phone.value,text:fields.message.value.trim(),consent:fields.privacy.checked,
        chosen:[...form.querySelectorAll('[name=question]:checked')].map(input => input.value)});
    } catch (error) {
      notice.textContent = error.message;
      (fields[error.field] || fields.phone).focus();
      return;
    }
    if (!fields.privacy.checked) {
      notice.textContent = '개인정보 수집·이용 동의에 체크해 주세요.';
      fields.privacy.focus();
      return;
    }
    submit.disabled = true;submit.textContent = '보내는 중…';
    try {
      const saved = await send(askArguments(payload));
      rememberInquiry({token:saved?.token,listing:payload.listingId,title:payload.listingTitle});
      const event = buildInquiryAnalyticsEvent(payload);
      globalThis.gtag?.('event',event.name,event.params);
      done(saved?.token);
    } catch {
      notice.textContent = '문의를 보내지 못했어요. 잠시 후 다시 시도하거나 전화해 주세요.';
      failureCall.hidden = false;notice.focus();
    } finally {submit.disabled = false;submit.textContent = '문의 남기기';}
  });
  return form;
}

export function askForm(listing,getClient) {
  const box = el('details',null,{class:'ask-listing',id:'ask'});
  const form = askFields({questions:QUESTIONS,build:values => askPayload({listing,...values}),
    send:async args => requireResult((await getClient()).rpc('pf_submit_inquiry_with_link',args)),
    done(token) {
      const receipt = el('section',null,{class:'ask-receipt',tabindex:'-1'});
      receipt.append(el('h3','문의를 남겼어요'),el('p','중개사가 확인한 뒤 남기신 번호로 전화하거나, 내 문의에 답을 남겨요.'));
      const answer = inquiryLink(token);
      if (answer) receipt.append(link('내 문의 보기',answer,'button primary'));
      box.replaceWith(receipt);receipt.focus();
    }});
  const before = myInquiries().find(row => row.listing === listing.id);
  if (before) {
    const past = el('p',null,{class:'ask-past'});
    past.append(link('이 집에 남긴 내 문의와 답 보기',inquiryLink(before.token),'button'));
    form.prepend(past);
  }
  box.append(el('summary',before ? '글로 문의하기, 내 문의 보기' : '글로 문의하기'),form);
  return box;
}

// Links that end in #ask open the form on a home's page.
export function openAsk() {
  const box = document.getElementById('ask');
  if (!box) return;
  const open = () => {
    if (location.hash !== '#ask') return;
    box.open = true;box.scrollIntoView({block:'start'});
  };
  open();
  addEventListener('hashchange',open);
}
