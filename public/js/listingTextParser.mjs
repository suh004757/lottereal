import {complexNames} from '../jamsilsari/js/complexData.mjs';
import {COMPLEX_ADDRESSES} from '../jamsilsari/js/listingRequestForm.mjs';
import {SERVICE_DONGS} from '../jamsilsari/js/legalListing.mjs';
import {formatManwonAmount} from './utils/propertyPrice.mjs';

// Fill the 잠실살이 publication form from pasted listing text (직방·다방 copy,
// 카톡 메시지, 메모). Runs in the browser only: the text is never sent anywhere.
// Returns only values it is sure about; anything ambiguous is left for the
// admin to type. Amounts are 만원, matching the form.

const DIRECTIONS = ['남동', '남서', '북동', '북서', '남', '북', '동', '서'];
const USES = [
  [/오피스텔/, '업무시설(오피스텔)'],
  [/아파트/, '공동주택(아파트)'],
  [/(빌라|다세대|연립)/, '공동주택(다세대)'],
  [/(다가구|단독주택)/, '단독주택(다가구)'],
];

function compact(value) {
  return String(value ?? '').replace(/,/g, '').replace(/\s+/g, ' ').trim();
}

// "5억 5천" → 55000, "5억5000" → 55000, "1억" → 10000, "2,500만" → 2500, "250" → 250,
// "8억5백" → 80500, "0.8백만" → 80, "850,000,000원" → 85000 (원 amounts are divided).
export function parseManwon(value, { allowZero = false } = {}) {
  const text = compact(value).replace(/\s/g, '');
  const won = text.match(/^(\d+(?:\.\d+)?)원$/);
  if (won) {
    const n = Number(won[1]);
    if (n === 0) return allowZero ? 0 : null;
    return n >= 10000 ? Math.round(n / 100) / 100 : null;
  }
  const match = text.match(/^(?:(\d+(?:\.\d+)?)억)?(?:(\d+(?:\.\d+)?)(천|백)?)?(만)?원?$/);
  if (!match || (!match[1] && !match[2]) || (match[4] && !match[2])) return null;
  const eok = match[1] ? Number(match[1]) * 10000 : 0;
  const rest = match[2] ? Number(match[2]) * ({ 천: 1000, 백: 100 }[match[3]] ?? 1) : 0;
  const total = Math.round((eok + rest) * 100) / 100;
  if (!Number.isFinite(total)) return null;
  if (total === 0) return allowZero ? 0 : null;
  return total > 0 ? total : null;
}

// After 억, take a second number only when it is clearly money (5천, 500, 5000, 50만).
// "2억 3/15층", "12억 101동" and "12억 84㎡" are 2억, 12억 and 12억.
const REST = '(?:\\s*\\d+(?:\\.\\d+)?(?:천|백)|\\s*\\d{3,4}(?![\\d.]|\\s*(?:동|호|층|평|㎡|m|세대|년|/))|\\s*\\d+(?=\\s*만))';
const MONEY = `(\\d+(?:\\.\\d+)?억${REST}?(?:\\s*만)?(?:\\s*원)?|\\d+(?:\\.\\d+)?(?:천|백)?(?:\\s*만)?(?:\\s*원)?)`;

// Numbers that are not the price: phone numbers, the fee, dates, "월세 불가".
function priceText(text) {
  return text
    .replace(/(?<!\d)0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g, ' ; ')
    .replace(new RegExp(`관[리라]비[^\\d]{0,8}?${MONEY}(?:\\s*(?:[-~～∼+]|이상|이하)\\s*(?:[가-힣]+\\s*)?${MONEY})?`, 'g'), ' ; ')
    .replace(/(?:19|20)\d{2}\s*[.\-/년]\s*(?:1[0-2]|0?[1-9])\s*[.\-/월]\s*(?:3[01]|[12]\d|0?[1-9])(?!\d)\s*일?/g, ' ; ')
    .replace(/(?<![\d.,/억])(?:1[0-2]|0?[1-9])\s*월(?!\s*(?:세|차임))(?:\s*\d{1,2}\s*일)?/g, ' ; ')
    .replace(/입주(?:일|\s*가능일?)?\s*:?\s*\d{1,2}\s*\/\s*\d{1,2}(?!\s*층)/g, '입주 ; ')
    .replace(/(?<![\d/])\d{1,2}\s*\/\s*\d{1,2}\s*일?\s*(?:이후\s*)?입주/g, ' ; 입주')
    .replace(/\b\d+\s*\/\s*\d+\s*(?:개월|년|주|일)(?![가-힣])/g, ' ; ')
    .replace(/(월세|전세|매매)\s*(?:불가|안\s*됨|x)(?![가-힣])/gi, ' ; ');
}

function transaction(text) {
  const found = ['월세', '전세', '매매'].filter(word => text.includes(word));
  if (found.length === 1) return found[0];
  if (found.length > 1) return null;
  if (/보증금[^\n]*월\s*(?:세|차임|\d)/.test(text)) return '월세';
  if (/^\s*\d+(?:\.\d+)?억(?:\s*\d+천?)?\s*\/\s*\d+(?:\.\d+)?\s*(?:만원?)?\s*$/.test(text)) return '월세';
  return null;
}

function prices(text, tx) {
  const out = {};
  // "4억~5억", "2억에서 3억", "4억 또는 5억" have no single price, so the admin types it.
  if (/[\d억천백만원]\s*(?:[~～∼–-]|에서|또는)\s*\d/.test(text)) return out;
  if (/[\d억천백만원]\s*(?:내외|정도|이상|이하|미만|초과)(?![가-힣])/.test(text)) return out;
  // "1억 50" may be one price or a deposit and a rent.
  if (/억\s*\d{1,2}(?:\s*만\s*원?)?(?=\s*(?:$|[,;)])|\s+\d)/.test(text)) return out;
  // Not a floor ("12/25층") or a date ("2008/09/30").
  const slash = text.match(new RegExp(`(?<![\\d/.])${MONEY}\\s*/\\s*${MONEY}(?![\\d/.]|\\s*층)`));
  // Stop at the full amount (not "1" of "1억"), and skip "12/25층".
  const notFloor = '(?![\\d억천백.])(?!\\s*/\\s*\\d)(?!\\s*층)';
  const deposit = text.match(new RegExp(`보(?:증금)?\\s*:?\\s*${MONEY}${notFloor}`));
  // A bare "월 80" counts only right after the deposit ("보증금 1억 월 80", "보증금 1500 / 월 90").
  const rentMatch = text.match(new RegExp(`월\\s*(?:세|차임)\\s*:?\\s*${MONEY}${notFloor}(?!\\s*에\\s*\\d)`));
  const pairMatch = text.match(new RegExp(`보(?:증금)?\\s*:?\\s*${MONEY}\\s*[,/]?\\s*월\\s*:?\\s*${MONEY}${notFloor}`));
  const rent = rentMatch ? rentMatch[1] : pairMatch?.[2];
  if (tx === '월세') {
    // "1000/80" is the most explicit form brokers use, so it wins.
    if (slash) {
      out.deposit = parseManwon(slash[1], { allowZero: true });
      out.rent = parseManwon(slash[2]);
    } else {
      if (deposit) out.deposit = parseManwon(deposit[1], { allowZero: true });
      if (rent) out.rent = parseManwon(rent);
    }
  } else if (tx === '전세') {
    const value = text.match(new RegExp(`(?:전세가?|보증금)\\s*:?\\s*${MONEY}`));
    if (value) out.deposit = parseManwon(value[1]);
  } else if (tx === '매매') {
    const value = text.match(new RegExp(`(?:매매\\s*가액?|매매|매가)\\s*:?\\s*${MONEY}`));
    if (value) out.price = parseManwon(value[1]);
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null));
}

function isoDate(y, m, d) {
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) return null;
  return date.toISOString().slice(0, 10);
}

const DATE = '(\\d{4})\\s*[.\\-/년]\\s*(\\d{1,2})\\s*[.\\-/월]\\s*(\\d{1,2})(?![\\d층호동대평])\\s*일?';

// A bare "가동" or "단일동" is a building, so an unknown name counts only after its 구.
const ADDRESS_DONG = new RegExp(`[가-힣]+구\\s*[가-힣]+\\d{0,2}동(?![가-힣])|(?<![가-힣])(?:${SERVICE_DONGS.join('|')})(?![가-힣])`);

function location(text) {
  const line = text.split(/\n|,|·/).find(part => ADDRESS_DONG.test(part));
  if (!line) return null;
  const start = line.search(new RegExp(`서울|${ADDRESS_DONG.source}`));
  // One-line posts run the address into price and features; the address ends there.
  const cleaned = line.slice(start)
    .replace(/\s*(?:매매|전세|월세|보증금|관[리라]비|전용|공급|입주|주차|욕실|화장실|방\s*\d|\d+\s*룸|[남북동서]{1,2}향(?![가-힣])|\d+(?:\.\d+)?\s*(?:억|㎡|m2|m²|평)|(?:B|-)?\d+\s*(?:층\s*)?\/\s*(?:총\s*)?\d+).*$/i, '')
    .replace(/\d+\s*호(?![가-힣])/g, '') // 호수는 공개 소재지에 넣지 않는다
    .replace(/\d+\s*층(?![가-힣])/g, '')
    .replace(/(매매|전세|월세|아파트|오피스텔|빌라)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 3 ? cleaned.slice(0, 80) : null;
}

export function parseListingText(input) {
  const text = String(input ?? '').replace(/\r/g, '');
  const flat = compact(text);
  const fields = {};
  const money = priceText(flat);
  const tx = transaction(money);

  const loc = location(text);
  if (loc) fields.location = loc;

  const area = flat.match(/전용(?:면적)?\s*:?\s*(\d+(?:\.\d+)?)\s*(?:㎡|m2|m²|제곱미터)/i)
    ?? (!/공급|전용/.test(flat) ? flat.match(/(\d+(?:\.\d+)?)\s*(?:㎡|m2|m²)/i) : null);
  if (area && Number(area[1]) > 0 && !/^\s*(?:내외|정도|이상|이하|[~～∼-])/.test(flat.slice(area.index + area[0].length))) fields.area = Number(area[1]);

  const uses = USES.filter(([pattern]) => pattern.test(flat));
  if (uses.length === 1) fields.use = uses[0][1];

  // "B1" and "-1" are basement floors; "1.5" is not a floor.
  const F = '(?<![\\d.])(B\\d+|-?\\d+)';
  const floor = flat.match(new RegExp(`${F}\\s*층?\\s*/\\s*(?:총\\s*)?(\\d+)\\s*층`))
    ?? flat.match(new RegExp(`(?:해당\\s*층|층수)\\s*:?\\s*${F}\\s*층?\\s*\\(?\\s*총\\s*(\\d+)\\s*층`))
    ?? flat.match(new RegExp(`${F}\\s*층\\s*\\(\\s*총\\s*(\\d+)\\s*층\\s*\\)`))
    ?? flat.match(new RegExp(`${F}\\s*층\\s*/\\s*(?:총\\s*)?(\\d+)(?![\\d.]|\\s*[가-힣])`))
    ?? flat.match(new RegExp(`해당\\s*층\\s*:?\\s*${F}\\s*층?.{0,12}?(?:전체|총)\\s*층\\s*:?\\s*(\\d+)`));
  if (floor && !/\d\s*층?\s*[~～∼–-]\s*(?:B|-)?\d+\s*층/.test(flat)) {
    const level = Number(floor[1].replace(/^B/, '-'));
    const total = Number(floor[2]);
    if (level !== 0 && total >= 1 && total <= 150 && level <= total) {
      fields.floor = level;
      fields.total_floors = total;
    }
  }

  const rooms = flat.match(/방\s*:?\s*(\d+)\s*개?/) ?? flat.match(/(\d+)\s*룸/);
  const rangedCount = (match) => /^\s*(?:[~～∼–/+.-]\s*\d|(?:내외|이상|이하|또는)(?![가-힣]))/.test(flat.slice(match.index + match[0].length));
  if (rooms && !rangedCount(rooms)) fields.rooms = Number(rooms[1]);
  const baths = flat.match(/(?:욕실|화장실)\s*:?\s*(\d+)\s*개?/) ?? flat.match(/(\d+)\s*(?:욕실|화장실)/);
  if (baths && !rangedCount(baths)) fields.baths = Number(baths[1]);

  const directions = new Set(flat.match(new RegExp(`(?:${DIRECTIONS.join('|')})향`, 'g')) ?? []);
  if (directions.size === 1) {
    fields.direction = [...directions][0];
    const basis = flat.match(/(거실|안방|주방)\s*(?:창\s*)?기준/);
    if (basis) fields.direction_basis = basis[1];
  }

  const approved = flat.match(new RegExp(`(?:사용\\s*승인일?|준공일?)\\s*:?\\s*${DATE}`));
  if (approved) {
    const iso = isoDate(approved[1], approved[2], approved[3]);
    if (iso) fields.approved_on = iso;
  }

  const parking = flat.match(/주차\s*(?:대수|가능)?\s*:?\s*(\d+)\s*대(?!\s*\.\d)/);
  if (parking && !rangedCount(parking) && !/주차[^0-9]*\d+\.\d/.test(flat)) fields.parking = Number(parking[1]);
  else if (/주차\s*(불가|없음|안\s*됨)/.test(flat)) fields.parking = 0;

  const notNow = /즉시\s*(?:입주\s*)?(?:불가|어려|안\s*됨)|즉시\s*입주할\s*수\s*없/.test(flat);
  if (!notNow && /즉시\s*입주|입주\s*(?:가능일?|일)?\s*:?\s*즉시/.test(flat)) fields.move_in = '즉시';
  else if (!notNow) {
    const moveIn = flat.match(new RegExp(`입주(?:일|\\s*가능일?)?\\s*:?\\s*${DATE}`)) ?? flat.match(new RegExp(`${DATE}\\s*(?:이후\\s*)?입주`));
    // "3/15~3/28" is a window, not a date.
    if (moveIn && !/^\s*(?:[~～∼–-]|이전|전까지|까지|부터\s*\d|협의|불가)/.test(flat.slice(moveIn.index + moveIn[0].length))) {
      const iso = isoDate(moveIn[1], moveIn[2], moveIn[3]);
      if (iso) fields.move_in = iso;
    }
  }

  // One plain amount only: "내외", "+ 공용 3만원", ranges and a second 관리비 line are left blank.
  if ((flat.match(/관리비/g) ?? []).length === 1) {
    if (/관리비\s*:?\s*(없음|무)(?![가-힣])/.test(flat)) {
      fields.fee = 0;
      fields.fee_basis = '관리비 없음';
    } else {
      const fee = flat.match(new RegExp(`관리비\\s*(?:\\(월\\))?\\s*:?\\s*(?:월\\s*)?${MONEY}`));
      if (fee) {
        const rest = flat.slice(fee.index + fee[0].length);
        const unit = /[만원]$/.test(fee[1]);
        const closed = unit || /^\s*(?:$|[,;·/]|(?:주차|입주|방|욕실|전용|공급|보증금|월세))/.test(rest);
        const value = parseManwon(fee[1]);
        if (closed && value != null && !/^\s*(?:[-~～∼+\d.]|에서|또는|내외|정도|선|이상|이하|원|천)/.test(rest)) fields.fee = value;
      }
    }
  }

  Object.assign(fields, prices(money, tx));
  return { tx, fields };
}

const PHONE = /(?<!\d)(?:\+82[ .-]?(?:\(0\)|0)?|0)\d{1,2}[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g;
const UNIT = /(?<!\d)\d{1,4}\s*동\s*[-/]?\s*\d{1,5}(?:\s*호|(?![\d.]|\s*(?:층|억|평|타입|년|월|일|만원|㎡|대)))|(?<!\d)\d{1,5}\s*호(?![가-힣])/g;
const ENTRY = /(?:(?:공동\s*현관|현관|출입(?:문)?|도어\s*락)\s*(?:비밀\s*)?(?:번호|코드|비번|PIN)?|비밀\s*번호|비번|핀\s*번호)\s*(?:는|[:=])?\s*[*#\d]+(?:[.-][*#\d]+)*/gi;
const DONG = /(?<![가-힣])(?:잠실|신천|송파|삼전|석촌|방이|가락|문정)동(?![가-힣])/g;
const NEAR = /인근|근처|부근|맞은편|건너편|옆\s*(?:집|건물|단지|빌라)|[옆앞](?=\s|[,/]|$)|비교/;
const AMBIGUOUS = /^\s*(?:[~～∼–+/-]\s*\d|\d|[.]\d|내외|정도|이상|이하|미만|초과|또는|아니|불가|별도)/;
const HAS_TX = /매매|전세|월세/;
const labels = {price:'매매가', deposit:'보증금', rent:'월세'};
const roadOf = name => COMPLEX_ADDRESSES[name]?.replace(/^서울특별시 송파구 /, '');
const roadsIn = text => [...text.matchAll(/(?<![가-힣\d])[가-힣\d]+(?:로|길)\s*\d+(?:-\d+)?(?![\d-])/g)].map(m => m[0]);

function knownPlace(text, complexes) {
  const dongs = [...new Set(text.match(DONG) ?? [])];
  const roads = roadsIn(text);
  const matches = complexes.filter(complex => complexNames(complex).some(name => {
    const pattern = name.replace(/\s/g, '').split('').map(char => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    return new RegExp(`(?<![가-힣\\d])${pattern}(?![가-힣\\d])`).test(text);
  }) || roads.includes(roadOf(complex.name)));
  if (dongs.length > 1 || matches.length > 1 || (matches[0] && dongs[0] && dongs[0] !== matches[0].dong) || NEAR.test(text)) return {};
  return {dong: dongs[0], complex: matches[0]};
}

function safeDraft(place, tx, fields, approxFee) {
  const subject = [place, tx].filter(Boolean).join(' ');
  const facts = [];
  for (const [key, label] of Object.entries(labels)) {
    if (fields[key] != null) facts.push(`${tx === '전세' && key === 'deposit' ? '전세금' : label} ${formatManwonAmount(fields[key]) || '없음'}`);
  }
  if (fields.area) facts.push(`전용 ${fields.area}㎡`);
  if (fields.floor != null) facts.push(`${fields.total_floors ? `총 ${fields.total_floors}층 중 ` : ''}${fields.floor < 0 ? `지하 ${-fields.floor}` : fields.floor}층`);
  if (fields.direction) facts.push(fields.direction);
  if (fields.rooms != null) facts.push(`방 ${fields.rooms}개`);
  if (fields.baths != null) facts.push(`욕실 ${fields.baths}개`);
  if (fields.fee != null) facts.push(`관리비 ${approxFee ? '약 ' : ''}${fields.fee}만원`);
  if (fields.move_in) facts.push(fields.move_in === '협의' ? '입주일 협의' : `${fields.move_in} 입주`);
  return {
    title: place && tx ? subject : '',
    description: facts.length ? `${subject ? `${subject}. ` : ''}${facts.join(', ')}.` : '',
  };
}

// Richer staff-editor mode. The old entry point keeps its narrow contract for
// the other forms. The catalog is public static data, not a lookup on the note.
const spokenDigits = {일:1,이:2,삼:3,사:4,오:5,육:6,칠:7,팔:8,구:9};
const spokenCounts = {하나:1,한:1,둘:2,두:2,셋:3,세:3,넷:4,네:4};

// Phone dictation writes amounts and counts as words. Only words next to a clear
// unit become digits; "이천에 구십" stays as it is because its unit is not said.
export function digitsFromSpeech(text) {
  const number = words => {
    if (/[일이삼사오육칠팔구]{2}/.test(words)) return words;
    let total = 0, digit = 0;
    for (const char of words) {
      const place = {십:10,백:100,천:1000}[char];
      if (place) { total += (digit || 1) * place; digit = 0; }
      else digit = spokenDigits[char];
    }
    return total + digit;
  };
  return String(text ?? '')
    .replace(/(?<![가-힣\d])([일이삼사오육칠팔구십백천]+)\s?(?=억|만\s?원|층(?!간|별)|평(?![가-힣]))/g, (_, words) => number(words))
    .replace(/(억\s*)([일이삼사오육칠팔구십백천]+)(?=\s?만\s?원)/g, (_, unit, words) => unit + number(words))
    .replace(/(억\s*)([일이삼사오육칠팔구])천(?![가-힣])/g, (_, unit, digit) => `${unit}${spokenDigits[digit]}천`)
    .replace(/(방|욕실|화장실)(은|이)?\s*(?:(한|두|세|네)\s*(?:개|칸)|(하나|둘|셋|넷)(?![가-힣]))/g, (_, room, particle, short, long) => `${room} ${spokenCounts[short || long]}개`)
    .replace(/(주차(?:는)?\s*)(한|두|세|네)\s*대(?![가-힣])/g, (_, label, count) => `${label}${spokenCounts[count]}대`)
    .replace(/(보증금[^;\n]{1,20}?)에\s*월\s*(?=\d)/g, '$1에 월세 ');
}

export function parseListingPaste(input, complexes = []) {
  const original = digitsFromSpeech(String(input ?? '').normalize('NFKC'));
  let removedPrivate = false;
  const clean = original.replace(ENTRY, redact).replace(PHONE, redact).replace(UNIT, redact);
  function redact() { removedPrivate = true; return ' ; '; }
  // Keep commas that separate facts from fusing numbers; only strip digit groups.
  const flat = clean.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '').replace(/[\s]+/g, ' ').trim();
  const {dong, complex} = knownPlace(flat, complexes);
  const place = complex?.name || dong;
  const notes = [];
  const note = (field, message) => notes.push({field, message});

  const fees = [...flat.matchAll(/관리비(?:는|가)?\s*:?\s*(?:월\s*)?(\d+(?:\.\d+)?)\s*(만원|만|원)?\s*(정도|쯤)?/g)];
  let approxFee = false;
  // Delimit a closed fee before a new field even when the fee has no unit.
  const shaped = flat.replace(/관리비(?:는|가)?\s*:?\s*(\d+(?:\.\d+)?)(?=\s+\d+\s*층)/g, '관리비 $1;');
  const {tx: legacyTx, fields} = parseListingText(shaped.replace(/,/g, ';'));
  let tx = legacyTx;
  delete fields.location; // Never use a free-text address fragment in the editor.
  if (place) {
    const hasOtherAddress = roadsIn(flat).some(road => road !== roadOf(complex?.name));
    const address = COMPLEX_ADDRESSES[complex?.name] || dong;
    if (!hasOtherAddress && address) fields.location = address;
    if (!fields.location) note('location', `${place}의 주소를 확인해 주세요.`);
    if (complex && !fields.use && !/빌라|오피스텔|다세대|연립|단독|다가구/.test(flat)) fields.use = '공동주택(아파트)';
  }
  // The catalog only gives a build year, not a building's approval date.
  // An explicit, valid approval date from the note is still usable.

  const money = priceText(flat.replace(/,/g, ';'));
  const amountTail = `(?![\\d.억천백만원]|\\s*(?:층|동|호|평|㎡|타입|년|월(?!세)|일|대|룸|제곱))`;
  const slashPattern = new RegExp(`(?<![\\d/.+-])${MONEY}\\s*/\\s*${MONEY}${amountTail}(?!\\s*/|\\s*[~～∼–-]\\s*\\d)`, 'g');
  const slashMoney = money.replace(/(?<![\d.])\d{1,2}\s*\/\s*\d{1,2}(?!\d)(?=\s*(?:$|;|입주|이사|가능))|(?<![\d.])\d+\s*\/\s*\d+\s*(?:층|호|동|평|타입|년|월|일)/g, ' ; ');
  const pairs = [...slashMoney.matchAll(slashPattern)];
  const chatPairs = [...money.matchAll(new RegExp(`(?:보증금(?:은|이)?|월세)\\s*:?\\s*${MONEY}\\s*에\\s*${MONEY}${amountTail}(?=\\s*(?:이요|요|입니다|[.;]|$|방|욕실|남향|입주))`, 'g'))]
    .filter(pair => parseManwon(pair[1]) > parseManwon(pair[2]));
  const numericRange = /[\d억천백만원]\s*(?:[~～∼–-]|에서|또는)\s*\d/.test(slashMoney);
  if (!tx && !HAS_TX.test(money) && chatPairs.length === 1) tx = '월세';
  if (!tx && !HAS_TX.test(money) && place && pairs.length === 1 && !numericRange &&
      parseManwon(pairs[0][1]) >= 100 && parseManwon(pairs[0][2]) < parseManwon(pairs[0][1])) tx = '월세';

  if (tx === '월세') {
    // Prefer no price to choosing one of two quoted alternatives.
    delete fields.deposit;
    delete fields.rent;
    const candidates = [
      ...pairs.filter(pair => !/^[\d.]+$/.test(pair[1]) || Number(pair[1]) >= 100 || Number(pair[1]) === 0),
      ...chatPairs,
    ];
    const explicit = prices(money.replace(slashPattern, ' ; '), tx);
    if (!numericRange && candidates.length === 1) {
      const [, deposit, rent] = candidates[0];
      const values = {deposit: parseManwon(deposit, {allowZero:true}), rent: parseManwon(rent)};
      for (const key of ['deposit','rent']) if (values[key] != null && (explicit[key] == null || values[key] === explicit[key])) fields[key] = values[key];
    } else if (!numericRange && !candidates.length && !pairs.length && !/[\d억천백만원]\s*에\s*\d/.test(money)) {
      const safeMoney = money.replace(/\d+\s*\/\s*\d+(?!\d)/g, ' ; ');
      Object.assign(fields, prices(safeMoney, tx));
    }
  } else if (tx) {
    const key = tx === '매매' ? 'price' : 'deposit';
    const tag = tx === '매매' ? '(?:매매\\s*가액?|매매|매가)' : '(?:전세가?|보증금)';
    const normalized = money;
    const candidates = [...normalized.matchAll(new RegExp(`${tag}\\s*:?\\s*${MONEY}${amountTail}`, 'g'))];
    // Bracketed transaction headings often precede the place, not the amount.
    const trailing = place && !candidates.length && /^\s*\[(?:매매|전세)\]/.test(flat)
      ? [...normalized.matchAll(new RegExp(`(?<![\\d./])${MONEY}${amountTail}`, 'g'))].filter(m => m[1].includes('억')) : [];
    const hits = candidates.length ? candidates : trailing;
    const legacyValue = fields[key];
    delete fields[key];
    const tail = hits.length === 1 ? normalized.slice(hits[0].index + hits[0][0].length) : '';
    const nextField = /^\s*(?:\/\s*)?\d+(?:\.\d+)?\s*(?:층|평|타입|㎡|룸|동|호)/.test(tail);
    const uncertainSuffix = /억\s*\d{1,2}\s*만(?:원)?$/.test(hits[0]?.[1] ?? '') && legacyValue == null;
    if (!numericRange && hits.length === 1 && !uncertainSuffix && (nextField || !AMBIGUOUS.test(tail))) {
      const value = parseManwon(hits[0][1]);
      if (value != null && (/[억만원]/.test(hits[0][1]) || /^\d{4,}$/.test(hits[0][1]))) fields[key] = value;
    }
  }

  const reversed = [...flat.matchAll(/(?<![\d.])([1-9]\d{0,2})\s*층\s*중\s*([1-9]\d{0,2})\s*층/g)];
  const floorNumbers = [...flat.matchAll(/(?<![\d.B-])([1-9]\d{0,2})\s*층/g)];
  if (reversed.length === 1 && floorNumbers.length === 2) {
    const [, total, level] = reversed[0].map(Number);
    if (level <= total && total <= 150) Object.assign(fields, {floor:level, total_floors:total});
  } else if (fields.floor == null && floorNumbers.length === 1 && !/총\s*\d|전체|옥탑|복층|[\d층]\s*[/~～∼–-]\s*\d/.test(flat)) {
    const hit = floorNumbers[0];
    // "14층중 로얄층" states the building height, not the unit's floor.
    if (Number(hit[1]) <= 150 && /^\s*중(?!간)/.test(flat.slice(hit.index + hit[0].length))) fields.total_floors = Number(hit[1]);
    else if (Number(hit[1]) <= 150 && !AMBIGUOUS.test(flat.slice(hit.index + hit[0].length))) fields.floor = Number(hit[1]);
  }

  const areaKinds = [...flat.matchAll(/\d+(?:\.\d+)?\s*(?:평(?:형)?|타입|type)/gi)];
  const exclusive = [...flat.matchAll(/전용(?:면적)?\s*:?\s*(\d+(?:\.\d+)?)(?![\d.])\s*(?:㎡|m2|제곱미터)?/gi)];
  if (exclusive.length > 1) delete fields.area;
  if (fields.area == null && exclusive.length === 1) {
    const hit = exclusive[0];
    if (Number(hit[1]) > 0 && !/^\s*(?:평|타입|type|층|년|동|호|월|일|억|만원|%|대|룸)/i.test(flat.slice(hit.index + hit[0].length)) &&
        !AMBIGUOUS.test(flat.slice(hit.index + hit[0].length))) fields.area = Number(hit[1]);
  }
  if (fields.area == null && areaKinds.length) note('area', `“${areaKinds.map(m => m[0]).join(' / ')}” 표기가 있어요. 전용면적을 확인해 주세요.`);

  const namedRooms = [...flat.matchAll(/(?<![가-힣])(?:(원|투|쓰리|스리)룸)(?![가-힣])/g)];
  const roomCounts = [...flat.matchAll(/방\s*:?\s*(\d+)|(?<![\d.])(?:([1-9]\d*)\s*룸)/g)];
  if (namedRooms.length === 1 && !roomCounts.length && !/^\s*(?:또는|아니|[~～∼–])/.test(flat.slice(namedRooms[0].index + namedRooms[0][0].length))) fields.rooms = {원:1,투:2,쓰리:3,스리:3}[namedRooms[0][1]];
  if (new Set([...roomCounts.map(m => Number(m[1] ?? m[2])), ...namedRooms.map(m => ({원:1,투:2,쓰리:3,스리:3}[m[1]]))]).size > 1) delete fields.rooms;
  const bathCounts = [...flat.matchAll(/(?:욕실|화장실|(?<![가-힣])화|(?<![가-힣])욕)\s*:?\s*(\d+)(?![\d.])\s*개?/g)];
  if (bathCounts.length === 1 && !AMBIGUOUS.test(flat.slice(bathCounts[0].index + bathCounts[0][0].length))) fields.baths = Number(bathCounts[0][1]);
  if (bathCounts.length > 1) delete fields.baths;

  // A changed or partial count ("방 2개였는데 3개로", "주차 2대중 1대") is not the count.
  if (/방\s*:?\s*\d+\s*개?\s*(?:였|이었|에서|→|->)/.test(flat)) delete fields.rooms;
  if (/(?:욕실|화장실)\s*:?\s*\d+\s*개?\s*(?:였|이었|에서|→|->)/.test(flat)) delete fields.baths;
  if (/주차[^,;\d]*\d+\s*대\s*중/.test(flat)) delete fields.parking;

  if (fees.length === 1 && !/관리비\s*\(월\)/.test(flat)) {
    delete fields.fee;
    const [raw, number, unit, approximate] = fees[0];
    const tail = flat.slice(fees[0].index + raw.length);
    const closed = unit || /^(?:\s*(?:$|[;,/·]|\d+\s*층|주차|입주|방|욕실|전용|보증금))/.test(tail);
    if (closed && !/^\s*(?:[~～∼–+.-]|(?:에서|또는|내외|이상|이하|선|별도|포함)|\d+(?!\d|\s*층))/.test(tail)) {
      const value = parseManwon(`${number}${unit || ''}`);
      if (value != null) { fields.fee = value; approxFee = Boolean(approximate); }
    }
  }
  if (approxFee) note('fee', '관리비가 대략적인 금액으로 적혀 있어요. 실제 금액을 확인해 주세요.');

  const relativeDates = [...flat.matchAll(/(?<![\d/])(?:\d{1,2}\s*월\s*(?:초(?:순)?|중순|말(?:쯤)?|\d{1,2}\s*일)?|\d{1,2}\s*\/\s*\d{1,2})(?:\s*(?:이후|이전|중|쯤))?(?=\s*(?:[,.;]|입주|이사|가능|$))/g)]
    .filter(m => !/\d{4}\s*년\s*$/.test(flat.slice(0, m.index)) && !(/\//.test(m[0]) && pairs.some(p => p[0] === m[0])));
  const immediate = /바로\s*입주\s*가능|입주\s*바로\s*가능/.test(flat) && !/가능\s*하지\s*않|가능\s*아님/.test(flat);
  const negotiated = /협의\s*입주|입주(?:일|\s*일정)?\s*[:：]?\s*협의/.test(flat);
  if (relativeDates.length) {
    delete fields.move_in;
    note('move_in', `“${relativeDates.map(m => m[0].trim()).join(' / ')}” 표기가 있어요. 입주일을 확인해 주세요.`);
  } else if (!fields.move_in && immediate && !/불가|어려|안\s*됨|협의/.test(flat)) fields.move_in = '즉시';
  else if (!fields.move_in && negotiated && !/불가|어려|안\s*됨|즉시|바로|\d{4}\s*[년./-]/.test(flat)) {
    fields.move_in = '협의';
    note('move_in', '협의 입주라고 적혀 있어요. 입주일은 확인 후 입력해 주세요.');
  }
  if (fields.parking == null && /주차\s*가능/.test(flat)) note('parking', '주차 가능이라고 적혀 있어요. 주차대수를 확인해 주세요.');

  if (tx && /\d/.test(money) && fields[tx === '매매' ? 'price' : 'deposit'] == null) {
    note(tx === '월세' ? 'deposit' : 'price', '금액을 하나로 정하기 어려워 비워 두었어요. 글을 보고 적어 주세요.');
  }

  return {tx, fields, place, notes, removedPrivate, ...safeDraft(place, tx, fields, approxFee)};
}
