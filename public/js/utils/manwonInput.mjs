import {foldDigits} from './formInput.mjs';

// Keep the value exact through parsing, display and bigint RPC serialization.
export const MONEY_MAX = Object.freeze({budget:999999999n, monthly:9999999n, request:9223372036854775807n, member:100000000000n});
const whole = '(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)';
const simple = new RegExp(`^(${whole})(?:\\s*(만원|원))?$`);
const eok = new RegExp(`^(${whole})(?:\\.([0-9]+))?\\s*억(?:\\s*(?:([1-9])천|(${whole}))(?:\\s*만원)?)?$`);
const integer = text => BigInt(text.replaceAll(',', ''));
export const MONEY_EXAMPLE = '예: 35000 또는 3억 5천만원';

// Everyday wording: 5천만, 2천5백만원, 50만, 3억원. A bare 5천 stays rejected because its unit is unclear.
const everyday = text => text
  .replace(/(?<![\d,.])([1-9])천\s*(?:([1-9])백\s*)?(?=만)/, (_, thousands, hundreds) => `${thousands}${hundreds ?? 0}00`)
  .replace(/(?<![\d,.])([1-9])백\s*(?=만)/, '$100')
  .replace(/만(?:\s*원)?$/, '만원').replace(/억\s*원$/, '억');

export function readManwon(raw, {min = 0n, max = MONEY_MAX.request} = {}) {
  const text = everyday(foldDigits(raw).trim());
  if (!text) return {error:'empty'};
  let value;
  const plain = simple.exec(text);
  const compound = plain ? null : eok.exec(text);
  if (plain) {
    value = integer(plain[1]);
    if (plain[2] === '원') {
      if (value % 10000n) return {error:'syntax'};
      value /= 10000n;
    }
  } else if (compound) {
    const [,head, fraction, thousands, tail] = compound;
    if (fraction && (thousands || tail || /[1-9]/.test(fraction.slice(4)))) return {error:'syntax'};
    const remainder = fraction ? BigInt(fraction.slice(0,4).padEnd(4,'0')) : thousands ? BigInt(thousands)*1000n : tail ? integer(tail) : 0n;
    // Without an explicit unit, only a four-digit remainder is unambiguous.
    if (remainder >= 10000n || (tail && !text.endsWith('만원') && !/^[1-9](?:\d{3}|,\d{3})$/.test(tail))) return {error:'syntax'};
    value = integer(head)*10000n + remainder;
  } else return {error:'syntax'};
  if (value > max) return {error:'max'};
  if (value < min) return {error:'min'};
  return {value, text:formatManwon(value)};
}

export function formatManwon(value) {
  const eok = value / 10000n, rest = value % 10000n;
  return eok ? `${eok.toLocaleString('ko-KR')}억${rest ? ` ${rest.toLocaleString('ko-KR')}만원` : ''}` : `${rest.toLocaleString('ko-KR')}만원`;
}

export function moneyError(error, label, {min = 0n, max = MONEY_MAX.request} = {}) {
  if (error === 'max') return `${label}: 최대 ${formatManwon(max)}까지 적을 수 있어요. 한도 안의 금액을 적어 주세요.`;
  if (error === 'min') return `${label}: ${formatManwon(min)} 이상을 적어 주세요.`;
  return `${label}: 만원 단위로 딱 떨어지는 금액을 적어 주세요. ${MONEY_EXAMPLE}`;
}
