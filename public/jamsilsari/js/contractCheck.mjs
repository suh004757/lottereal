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

export function formatDay(value) {
  const [y,m,d] = value.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

// Each finding is one row: where it is, what is written, and what to do about it.
export function checkContract(type, raw) {
  const sale = type==='sale';
  const totalLabel = sale ? '매매대금' : '보증금';
  const findings = [], missing = [];
  const add = (level, code, where, written, suggest, ...fields) => findings.push({level, code, where, written, suggest, fields});
  const read = (key, label, parser, optional=false) => {
    const input = raw[key] ?? '';
    if (isBlank(input)) {
      if (!optional) missing.push([key,label]);
      return null;
    }
    const value = parser(input);
    if (value===null) {
      const day = parseDate(input);
      if (day?.invalid) add('fix','INVALID_DATE',label,formatDay(day.value),'달력에 없는 날이에요. 계약서의 날짜를 고쳐 달라고 하세요.',key);
      else add('check','INVALID',label,input.trim().slice(0,40),'읽지 못해서 맞춰 보지 않았어요. 숫자로 다시 적어 주세요.',key);
    }
    return value;
  };
  const total = read('total',totalLabel,parseAmount);
  const words = read('totalWords','한글로 적힌 금액',parseAmount,true);
  const down = read('down','계약금',parseAmount);
  const middle = read('middle','중도금',parseAmount,true);
  const balance = read('balance','잔금',parseAmount);
  if (type==='rent') read('rent','월세',parseAmount);

  const complete = down!==null && balance!==null && (middle!==null || isBlank(raw.middle??''));
  const paid = complete ? paymentAmounts(0,[down,middle,balance]).sum : null;
  if (amountsDiffer(total, words)) {
    const right = paid===BigInt(total) ? total : paid===BigInt(words) ? words : null;
    add('fix','AMOUNT_WORD_DIGIT',`${totalLabel}의 숫자와 한글`,`숫자는 ${formatWon(total)}, 한글은 ${formatWon(words)}`,
      right===null ? '둘 중 맞는 금액으로 같게 적으세요.' : `나눠 내는 돈을 더하면 ${formatWon(right)}이에요. 이 금액이 맞는지 보고 둘을 같게 적으세요.`,'total','totalWords');
  }
  if (total!==null && paid!==null && paid!==BigInt(total) && !(words!==null && paid===BigInt(words))) {
    const items = middle===null ? '계약금과 잔금' : '계약금, 중도금, 잔금';
    const gap = paid>BigInt(total) ? paid-BigInt(total) : BigInt(total)-paid;
    const others = BigInt(down)+BigInt(middle??0);
    const fit = others<BigInt(total) ? `나머지가 맞다면 잔금은 ${formatWon(BigInt(total)-others)}이에요.` : '금액을 하나씩 다시 보세요.';
    add('fix','PAYMENT_SUM',`${items}의 합`,`더하면 ${formatWon(paid)}, ${totalLabel}은 ${formatWon(total)}`,
      `${formatWon(gap)} ${paid>BigInt(total) ? '많아요' : '모자라요'}. ${fit}`,'total','down','middle','balance');
  }

  const readDate = (key, label, optional=false) => read(key,label,s => {
    const parsed = parseDate(s);
    return parsed && !parsed.invalid ? parsed.value : null;
  },optional);
  const labels = {signed:'계약일',middleDate:'중도금일',balanceDate:'잔금일'};
  const payments = paymentDateKeys.filter(key => Object.hasOwn(labels,key)).map(key => [key,readDate(key,labels[key],key==='middleDate' && middle===null)]).filter(([,value]) => value!==null);
  for (let i=1; i<payments.length; i++) {
    const [first,a] = payments[i-1], [second,b] = payments[i];
    if (datesOutOfOrder(a,b)) add('fix','DATE_ORDER',`${labels[first]}과 ${labels[second]}`,`${labels[first]} ${formatDay(a)}, ${labels[second]} ${formatDay(b)}`,
      `${labels[first]}이 ${labels[second]}보다 늦어요. 둘 중 잘못 적힌 날짜를 고치세요.`,first,second);
  }
  if (!sale) {
    const start = readDate('start','임대 시작일');
    const end = readDate('end','임대 종료일');
    const months = read('period','계약 기간',parsePeriod,isBlank(raw.period??'') && raw.customPeriod!==true);
    if (datesOutOfOrder(start,end,true)) add('fix','PERIOD_ORDER','임대 기간',`${formatDay(start)}부터 ${formatDay(end)}까지`,'끝나는 날이 시작하는 날보다 빠르거나 같아요. 연도를 먼저 보세요.','start','end');
    else if (start && end && months!==null) {
      const ends = expectedEnds(start,months);
      if (!ends.includes(end)) add('check','PERIOD_MISMATCH','임대 종료일',formatDay(end),`${months}개월 계약이면 보통 ${formatDay(ends[1])}이나 ${formatDay(ends[0])}이에요.`,'start','end','period');
    }
  }
  if (missing.length) add('check','MISSING','비어 있는 칸',missing.map(([,label]) => label).join(', '),'적어 주시면 그 부분도 맞춰 봐요.',...missing.map(([key]) => key));
  return findings;
}
