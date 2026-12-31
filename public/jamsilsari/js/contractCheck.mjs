// Pure value parsing and checks shared by manual entry and PDF extraction.
export const clean = s => s.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '');
export const compact = s => clean(s).replace(/\s/gu, '');
export const isBlank = s => /^(?:[-—–]+|없음|해당없음|미기재|□)?$/u.test(compact(s));
const digit = Object.fromEntries([...('영일이삼사오육칠팔구')].map((s,i) => [s,i]));
digit.공 = 0;
const small = {십:10n, 백:100n, 천:1000n};
const large = {만:10000n, 억:100000000n, 조:1000000000000n};

export function parseAmount(input) {
  const s = compact(input).replace(/^(?:금(?=[₩0-9영공일이삼사오육칠팔구십백천만억조])|₩)/u,'').replace(/^₩/u,'').replace(/(?:원정|원|정)$/u,'');
  if (!s || !/^[0-9,.영공일이삼사오육칠팔구십백천만억조]+$/u.test(s)) return null;
  // In shorthand, 3억5천 means 3억5천만. An explicit 원 preserves literal units.
  const text = /억[1-9일이삼사오육칠팔구]천$/u.test(s) && !/[원정]$/u.test(compact(input)) ? `${s}만` : s;
  let group=0n, total=0n, pending=null, scale=1n, lastSmall=10000n, lastLarge=10000000000000000n, afterLarge=false;
  for (const t of text.match(/[0-9][0-9,.]*|./gu)) {
    if (/^\d/u.test(t) || Object.hasOwn(digit,t)) {
      if (pending!==null) return null;
      if (Object.hasOwn(digit,t)) pending=BigInt(digit[t]);
      else {
        if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/u.test(t)) return null;
        const [a,b='']=t.replace(/,/gu,'').split('.');
        scale=10n**BigInt(b.length); pending=BigInt(a+b);
      }
      afterLarge=false;
    } else if (Object.hasOwn(small,t)) {
      const u=small[t];
      if (u>=lastSmall || ((pending??1n)*u)%scale) return null;
      group+=(pending??1n)*u/scale; pending=null; scale=1n; lastSmall=u; afterLarge=false;
    } else if (Object.hasOwn(large,t)) {
      const u=large[t];
      if (u>=lastLarge || afterLarge || (pending??0n)*u%scale) return null;
      total+=(group || pending!==null ? group*u+(pending??0n)*u/scale : u);
      group=0n; pending=null; scale=1n; lastSmall=10000n; lastLarge=u; afterLarge=true;
    } else return null;
  }
  if ((pending??0n)%scale) return null;
  const value=total+group+(pending??0n)/scale;
  return value<=BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

export function parseMoney(s) {
  const parts = s.split(/[(/=\[（]/u).map(p => p.replace(/[)\]）]\s*$/u,'').trim());
  if (parts.length>2) return null;
  const value = parseAmount(parts[0]);
  const alternate = parts.length===2 ? parseAmount(parts[1]) : null;
  return value===null || (parts.length===2 && alternate===null) ? null : {value, alternate};
}

export function formatWon(value) {
  let rest = BigInt(value);
  const parts = [];
  for (const [unit, power] of [['조',large.조],['억',large.억],['만',large.만],['',1n]]) {
    if (rest>=power) parts.push(`${(rest/power).toLocaleString('ko-KR')}${unit}`);
    rest %= power;
  }
  return `${parts.join(' ') || '0'} 원`;
}

const datePattern = /^(?:\d{4}년\d{1,2}월\d{1,2}일|\d{4}([./-])\d{1,2}\1\d{1,2}\.?|\d{8})$/u;
export function parseDate(s) {
  s = compact(s);
  if (!datePattern.test(s)) return null;
  const [y,m,d] = (/^\d{8}$/u.test(s) ? [s.slice(0,4),s.slice(4,6),s.slice(6,8)] : s.match(/\d+/gu)).map(Number);
  const length = [31, y%4===0 && (y%100!==0 || y%400===0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m-1];
  return {
    value: [String(y).padStart(4,'0'),String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-'),
    invalid: y<1 || !length || d<1 || d>length,
  };
}

export function parsePeriod(s) {
  const text = compact(s);
  const match = text.match(/^(?:(\d+)년)?(?:(\d+)개?월)?$/u);
  const months = /^\d+$/u.test(text) ? Number(text) : match && (match[1] || match[2]) ? Number(match[1]??0)*12 + Number(match[2]??0) : null;
  return Number.isSafeInteger(months) && months>0 && months<120000 ? months : null;
}

export function paymentAmounts(total, installments) {
  // Absent optional installments are excluded, not parsed as zero.
  const sum = installments.filter(value => value!=null).reduce((acc, value) => acc+BigInt(value), 0n);
  const difference = sum-BigInt(total);
  return {sum, difference};
}

export const amountsDiffer = (a, b) => a!=null && b!=null && a!==b;
export const datesOutOfOrder = (a, b, strict=false) => a!=null && b!=null && (strict ? a>=b : a>b);
export const paymentDateKeys = Object.freeze(['signed','downDate','middleDate','balanceDate']);
export function expectedEnds(start, months) {
  const [y,m,d] = start.split('-').map(Number);
  const target = new Date(0);
  target.setUTCFullYear(y,m-1+months,1);
  const last = new Date(target);
  last.setUTCMonth(last.getUTCMonth()+1,0);
  target.setUTCDate(Math.min(d,last.getUTCDate()));
  // Keep four-digit years for valid inputs, without truncating years above 9999.
  const iso = date => date.toISOString().split('T')[0];
  const sameDay = iso(target);
  target.setUTCDate(target.getUTCDate()-1);
  return [sameDay, iso(target)];
}

export function checkContract(type, raw) {
  const sale = type==='sale';
  const totalLabel = sale ? '매매대금' : '보증금';
  const findings = [];
  const add = (level, code, message, ...fields) => findings.push({level, code, message, fields});
  const read = (key, label, parser, skipped, optional=false) => {
    const input = raw[key] ?? '';
    if (isBlank(input)) {
      if (!optional) add('check','MISSING',`${label} 칸이 비어 있어요. ${skipped}`,key);
      return null;
    }
    const value = parser(input);
    if (value===null) add('check','INVALID',parseDate(raw[key] ?? '')?.invalid ? `${label} 칸에 적은 날짜는 달력에 없어요. ${skipped}` : `${label} 칸에 적은 값을 읽기 어려워요. ${skipped}`,key);
    return value;
  };
  const sumMissing = '금액 합계를 맞춰 보지 못했어요.';
  const wordMissing = '한글로 적힌 금액과 비교하지 못했어요.';
  const total = read('total',totalLabel,parseAmount,`${sumMissing}${!isBlank(raw.totalWords??'') ? ` ${wordMissing}` : ''}`);
  const words = read('totalWords','한글로 적힌 금액',parseAmount,wordMissing,true);
  const down = read('down','계약금',parseAmount,sumMissing);
  const middle = read('middle','중도금',parseAmount,sumMissing,true);
  const balance = read('balance','잔금',parseAmount,sumMissing);
  if (type==='rent') read('rent','월세',parseAmount,'월세 금액을 읽지 못했어요. 월세는 보증금 합계에 더하지 않아요.');

  if (amountsDiffer(total, words)) add('fix','AMOUNT_WORD_DIGIT',`${totalLabel} 칸은 ${formatWon(total)}이고, 한글로 적힌 금액은 ${formatWon(words)}이에요. 두 금액이 달라요.`,'total','totalWords');
  if (total!==null && down!==null && balance!==null && (middle!==null || isBlank(raw.middle??''))) {
    const {sum,difference} = paymentAmounts(total,[down,middle,balance]);
    if (difference!==0n) {
      const items = middle===null ? '계약금과 잔금' : '계약금, 중도금, 잔금';
      const gap = formatWon(difference<0n ? -difference : difference);
      const note = middle===null ? ' 중도금 칸이 비어서 적어 주신 금액만 더했어요.' : '';
      add('fix','PAYMENT_SUM',`${items}을 더하면 ${formatWon(sum)}이에요. 적힌 ${totalLabel} ${formatWon(total)}보다 ${gap} ${difference>0n ? '많아요' : '적어요'}.${note}`,'total','down','middle','balance');
    }
  }

  const readDate = (key, label, skipped, optional=false) => read(key,label,s => {
    const parsed = parseDate(s);
    return parsed && !parsed.invalid ? parsed.value : null;
  },skipped,optional);
  const labels = {signed:'계약일',middleDate:'중도금일',balanceDate:'잔금일'};
  const orderMissing = '이 날짜가 포함된 순서는 맞춰 보지 못했어요.';
  const payments = paymentDateKeys.filter(key => Object.hasOwn(labels,key)).map(key => [key,readDate(key,labels[key],orderMissing,key==='middleDate' && middle===null)]).filter(([,value]) => value!==null);
  for (let i=1; i<payments.length; i++) {
    const [first,a] = payments[i-1], [second,b] = payments[i];
    if (datesOutOfOrder(a,b)) add('fix','DATE_ORDER',`${labels[first]}(${a})이 ${labels[second]}(${b})보다 늦게 적혀 있어요.`,first,second);
  }
  if (!sale) {
    const checkingPeriod = !isBlank(raw.period??'') || raw.customPeriod===true;
    const periodMissing = '적어 주신 기간과 임대 날짜를 맞춰 보지 못했어요.';
    const leaseMissing = `임대 시작일과 종료일의 순서를 맞춰 보지 못했어요.${checkingPeriod ? ` ${periodMissing}` : ''}`;
    const start = readDate('start','임대 시작일',leaseMissing);
    const end = readDate('end','임대 종료일',leaseMissing);
    const months = read('period','계약 기간',parsePeriod,periodMissing,!checkingPeriod);

    if (datesOutOfOrder(start,end,true)) add('fix','PERIOD_ORDER','임대 종료일이 시작일보다 뒤인지 다시 봐 주세요.','start','end');
    else if (start && end && months!==null) {
      const ends = expectedEnds(start,months);
      if (!ends.includes(end)) add('check','PERIOD_MISMATCH',`임대 시작일에서 ${months}개월 뒤는 ${ends[0]}이에요. 그날이나 하루 전인 ${ends[1]}이 적힌 종료일과 맞는지 봐 주세요.`,'start','end','period');
    }
  }
  return findings;
}
