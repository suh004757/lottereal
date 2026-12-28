export const FEEDBACK_KINDS = Object.freeze({
  inconvenience:'불편해요', incorrect:'잘못된 내용이 있어요',
  suggestion:'이런 기능이 있으면 좋겠어요', praise:'좋아요',
});
const pages = new Set(['index','complex','dashboard','guide','listing','login','me','office','request','seek','terms','feedback']);

export function feedbackSource(value) {
  return pages.has(value) ? value : null;
}

// Keep this normalization and the numeric runs in step with migration 057.
export function cleanFeedback(value) {
  return value.replace(/[\t-\r]/g,' ').replace(/[\x00-\x1f\x7f-\x9f]/g,'')
    .replace(/^ +| +$/g,'');
}

export function hasFeedbackPhone(value) {
  return Array.from(value.matchAll(/[0-9](?:[ -]*[0-9])*/g), ([run]) =>
    run.replace(/[ -]/g,'').length).some(length => length >= 9 && length <= 11);
}

export function validateFeedback(kind, value, source) {
  const content = cleanFeedback(value);
  const length = Array.from(content).length;
  if (!Object.hasOwn(FEEDBACK_KINDS,kind)) return {error:'kind'};
  if (length < 5 || length > 500) return {error:'length'};
  if (hasFeedbackPhone(content)) return {error:'phone'};
  return {p_kind:kind,p_content:content,p_from:feedbackSource(source)};
}
