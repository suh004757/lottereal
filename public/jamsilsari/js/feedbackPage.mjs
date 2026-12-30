import {cleanFeedback,validateFeedback} from './feedbackModel.mjs';

const form = document.querySelector('#feedback-form');
const content = form.querySelector('textarea');
const counter = document.querySelector('#feedback-count');
const error = document.querySelector('#feedback-error');
const submit = form.querySelector('button');
const source = new URLSearchParams(location.search).get('from');
const messages = {
  kind:'어떤 의견인지 골라 주세요.',
  length:'내용을 5자부터 500자까지 적어 주세요.',
  phone:'전화번호처럼 보이는 숫자가 있어요. 지우고 다시 보내 주세요. 매물번호라면 마지막 몇 자리만 적거나 해당 매물 화면에서 신고해 주세요.',
};
function clearError() {
  error.textContent = '';
  content.removeAttribute('aria-invalid');
  for (const radio of form.elements.namedItem('kind')) radio.removeAttribute('aria-invalid');
}
function updateCount() {
  const remaining = 500 - Array.from(cleanFeedback(content.value)).length;
  counter.textContent = remaining >= 0 ? `${remaining}자 남았어요.` : `${-remaining}자 줄여 주세요.`;
}
function showValidation(problem) {
  const radios = [...form.elements.namedItem('kind')];
  const fields = problem === 'kind' ? radios : [content];
  for (const field of fields) field.setAttribute('aria-invalid','true');
  error.textContent = messages[problem];
  fields[0].focus();
}
form.addEventListener('input',() => {clearError();updateCount();});
updateCount();
form.addEventListener('submit',async event => {
  event.preventDefault();
  if (submit.disabled) return;
  clearError();
  const payload = validateFeedback(form.elements.namedItem('kind').value,content.value,source);
  if (payload.error) {showValidation(payload.error);return;}
  submit.disabled = true;
  submit.textContent = '보내는 중';
  try {
    const {getClient} = await import('./client.mjs');
    const {error:failure} = await getClient().rpc('pf_submit_feedback',payload);
    if (failure) throw failure;
    form.reset();
    form.hidden = true;
    const thanks = document.querySelector('#feedback-thanks');
    thanks.hidden = false;
    thanks.querySelector('h2').focus();
  } catch (failure) {
    if (failure?.message === 'FEEDBACK_PHONE') showValidation('phone');
    else error.textContent = failure?.message === 'FEEDBACK_RATE_LIMIT'
      ? '지금은 의견이 많이 들어왔어요. 잠시 뒤 다시 보내 주세요.'
      : '의견을 보내지 못했어요. 다시 시도해 주세요.';
  } finally {
    submit.disabled = false;
    submit.textContent = '보내기';
  }
});
submit.disabled = false;
