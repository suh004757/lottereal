export const textLength = value => [...value].length;
export const foldDigits = value => String(value ?? '').replace(/[０-９．，＋（）－：]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
export const foldDashes = value => value.replace(/[‐‑‒–—―−－]/g, '-');
export const PHONE_EXAMPLE = '예: 010-0000-0000 또는 02-0000-0000';

export function koreanPhone(value, {maxLength = 12} = {}) {
  let text = foldDashes(foldDigits(value)).trim();
  if (/^(?:\+\s*82|82(?=[\s(1-9]))/.test(text)) {
    text = text.replace(/^(?:\+\s*)?82[\s-]*(?:\(\s*0\s*\)[\s-]*)?/, '');
    // Many people keep the leading zero after the country code.
    if (!/^\(?\s*0/.test(text)) text = `0${text}`;
  }
  if (!/^(?:[0-9\s-]|\(\s*\d+(?:[\s-]+\d+)*\s*\))+$/.test(text)) return null;
  const number = text.replace(/[\s()-]/g, '');
  if (number.length > maxLength) return null;
  return /^(?:02\d{7,8}|(?:010|070)\d{8}|050\d{8,9}|0[3-6][1-5]\d{7,8}|0(?:11|16|17|18|19)\d{7,8}|080\d{7,8})$/.test(number) ? number : null;
}

export function phoneError(value, maxLength = 12) {
  return maxLength < 12 && koreanPhone(value)?.length > maxLength
    ? `이 양식에는 12자리 전화번호를 보낼 수 없어요. 다른 국내 번호를 적어 주세요. ${PHONE_EXAMPLE}`
    : `연락받을 국내 전화번호를 적어 주세요. ${PHONE_EXAMPLE}`;
}

export function readDecimal(value, {area = false, digits = 5, places = 6, min = 0, max = Infinity} = {}) {
  const text = foldDigits(value).trim().replace(area ? /\s*㎡$/ : /$^/, '');
  const match = /^(\d+)?(?:\.(\d+))?$/.exec(text);
  if (!match || !(match[1] || match[2]) || (match[1]?.length ?? 0) > digits || (match[2]?.length ?? 0) > places) return null;
  const number = Number(text);
  return number >= min && number <= max ? number : null;
}
