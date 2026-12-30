import {$,el,shell,failureCallAfter} from './shared.mjs';
import {foldDigits,foldDashes,koreanPhone,phoneError,textLength} from '../../js/utils/formInput.mjs';

export const OFFICE_JOIN_ROLES = ['대표','소속공인중개사','중개보조원'];
// Keep the reviewed notice and its stored version together.
export const OFFICE_JOIN_PRIVACY = Object.freeze({
  version:'office-join-078-v2',
  purpose:'이용 신청 접수, 등록된 사무소인지와 신청할 수 있는 분인지 확인, 결과 안내',
  fields:'사무소 이름, 등록번호, 신청하는 분 이름과 역할, 연락받을 번호 (선택: 전할 말)',
  retention:'신청을 승인하거나 거절하거나 취소하실 때까지 보관하고, 그 뒤 바로 지워요.',
  choice:'동의하지 않으셔도 되지만, 그러면 신청을 받을 수 없어요. 전할 말은 적지 않아도 괜찮아요.',
  consent:'신청에 필요한 개인정보를 수집하고 이용하는 데 동의해요 (필수).',
});
export const OFFICE_JOIN_INTRO = '아직 초대받지 않으셨다면 신청서를 남겨 주세요. 사무소를 확인하고 초대 링크를 보내드려요.';

// 등록증마다 번호 모양이 달라 줄표 위치는 따지지 않는다. 진짜 번호인지는 사람이 공공 기록에서 확인한다.
export function tidyRegistrationNo(input) {
  const value = foldDashes(foldDigits(input.normalize('NFC'))).replace(/[\s\u200b]/g,'').replace(/^등록번호:/,'').replace(/^제(?=[0-9])/,'').replace(/호$/,'');
  return value.replace(/^([0-9]{5})([0-9]{4})([0-9]{5})$/,'$1-$2-$3');
}

export function validateOfficeJoin(raw) {
  const text = key => typeof raw[key] === 'string' ? raw[key].replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,'') : '';

  const errors = {}, value = {};
  for (const [key,label,max] of [['office_name','사무소 이름',80],['registration_no','중개사무소 등록번호',30],['applicant_name','신청하는 분 이름',30],['role','역할',10],['phone','연락받을 번호',20],['message','전할 말',300]]) {
    const input = text(key);
    value[`p_${key}`] = key === 'phone' ? koreanPhone(input,{maxLength:11}) : (key === 'registration_no' ? tidyRegistrationNo(input) : input) || null;
    if (!input && key !== 'message') errors[key] = `${label} 항목을 확인해 주세요.`;
    else if (key !== 'phone' && key !== 'registration_no') {
      if (textLength(input) > max) errors[key] = `${label}: ${max}자를 넘었어요. ${max}자 이내로 적어 주세요.`;
      else if ((raw[key] != null && typeof raw[key] !== 'string') || (key === 'message' ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/).test(input)) errors[key] = `${label}: 보이지 않는 특수문자는 빼고 일반 글자로 적어 주세요.`;
    }
  }
  const number = value.p_registration_no ?? '';
  if (!number) errors.registration_no = '중개사무소 등록번호를 적어 주세요.';
  else if (/[^0-9가-힣-]/.test(number)) errors.registration_no = '등록번호 앞의 제목이나 기호를 빼고 숫자, 한글, 줄표(-)로 된 번호만 적어 주세요.';
  else if (number.length > 30) errors.registration_no = '번호가 너무 길어요. 등록번호만 적어 주세요.';
  else if (number.length < 5 || number.replace(/[^0-9]/g,'').length < 4) errors.registration_no = '번호가 너무 짧아요. 등록증에 적힌 번호를 끝까지 적어 주세요.';
  else if (!/^[0-9가-힣]+(?:-[0-9가-힣]+)*$/.test(number)) errors.registration_no = '줄표(-)가 겹치거나 맨 앞뒤에 있어요. 다시 확인해 주세요.';
  if (!OFFICE_JOIN_ROLES.includes(value.p_role)) errors.role = '역할을 골라 주세요.';
  if (!value.p_phone) errors.phone = phoneError(raw.phone,11);
  if (raw.privacy_consent !== true) errors.privacy_consent = '개인정보 안내를 읽고 동의해 주세요.';
  value.p_privacy_version = OFFICE_JOIN_PRIVACY.version;
  return {value,errors};
}

export function officeJoinFailure(error) {
  if (['PGRST202','42883','55000'].includes(error?.code)) return 'unavailable';
  if (['22023','P0001','42501'].includes(error?.code)) return 'failed';
  return 'unknown';
}

async function start() {
  shell();
  const form = $('#join-form'), submit = form.querySelector('[type=submit]'), notice = $('#join-unavailable'), status = $('#join-status');
  const failureCall = failureCallAfter(status);
  form.addEventListener('submit',event => event.preventDefault());
  const {getClient} = await import('./client.mjs');
  const client = getClient();
  for (const key of ['purpose','fields','retention','choice']) $(`#join-privacy-${key}`).textContent = OFFICE_JOIN_PRIVACY[key];
  $('#join-consent').textContent = OFFICE_JOIN_PRIVACY.consent;
  form.elements.role.append(...OFFICE_JOIN_ROLES.map(role => el('option',role,{value:role})));
  const raw = () => ({...Object.fromEntries(new FormData(form)),privacy_consent:form.elements.privacy_consent.checked});
  const paintError = (key,message) => {
    $(`#error-${key}`).textContent = message;
    if (message) form.elements[key].setAttribute('aria-invalid','true');
    else form.elements[key].removeAttribute('aria-invalid');
  };
  form.addEventListener('input',event => {
    if (!submit.disabled) status.hidden = failureCall.hidden = true;
    if (event.target.hasAttribute('aria-invalid')) paintError(event.target.name,validateOfficeJoin(raw()).errors[event.target.name] ?? '');
  });
  let pending = false, active = true;
  window.addEventListener('pagehide',() => {active = false; form.reset();},{once:true});
  window.addEventListener('pageshow',event => {if (event.persisted) location.reload();});
  form.addEventListener('submit',async () => {
    if (pending || !active || submit.disabled) return;
    failureCall.hidden = true;
    const {value,errors} = validateOfficeJoin(raw());
    for (const control of form.elements) if (control.name) paintError(control.name,errors[control.name] ?? '');
    const keys = Object.keys(errors);
    status.hidden = !keys.length;
    if (keys.length) {
      status.textContent = `${keys.length}개 항목을 확인해 주세요.`;
      form.elements[keys[0]].focus();return;
    }
    pending = true;submit.setAttribute('aria-disabled','true');submit.textContent = '보내는 중…';
    try {
      const {data,error} = await client.rpc('pf_submit_office_join',value);
      if (!active) return;
      if (error) throw error;
      if (data !== true) throw new Error('Unknown result');
      const receipt = el('section',null,{class:'panel seek-receipt',tabindex:'-1'});
      receipt.append(el('h2','신청을 받았어요'),el('p','등록된 사무소인지 확인한 뒤 대표님께 전화드려요. 확인이 끝나면 초대 링크를 보내드려요.'),el('p','사무소 대표번호로 전화드려요. 모르는 번호로 등록증이나 인증번호를 요구하면 보내지 마세요.'),el('a','매물 둘러보기',{href:'index.html',class:'button'}));
      form.reset();form.replaceWith(receipt);receipt.focus();
    } catch (error) {
      if (!active) return;
      const kind = officeJoinFailure(error);
      if (kind === 'unavailable') {submit.disabled = true;notice.hidden = false;}
      status.hidden = failureCall.hidden = false;
      status.textContent = kind === 'unavailable' ? '지금은 신청서를 보낼 수 없어요. 적은 내용은 아래에서 확인하거나 복사할 수 있어요.' : kind === 'failed' ? '신청서를 보내지 못했어요. 입력 내용을 확인하고 잠시 후 다시 시도하거나 전화해 주세요.' : '신청서를 받았는지 확인하지 못했어요. 잠시 후 같은 내용으로 다시 시도하거나 전화해 주세요.';
      status.focus();
    } finally {pending = false;submit.removeAttribute('aria-disabled');submit.textContent = '신청서 보내기';}
  });
  submit.disabled = false;
  notice.hidden = true;
  form.hidden = false;
}

if (typeof document !== 'undefined' && $('#join-form')) void start().catch(() => {});
