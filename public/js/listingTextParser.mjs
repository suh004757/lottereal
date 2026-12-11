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

// "5억 5천" → 55000, "5억5000" → 55000, "1억" → 10000, "2,500만" → 2500, "250" → 250
export function parseManwon(value) {
  const text = compact(value).replace(/\s/g, '').replace(/만원?$/, '');
  const match = text.match(/^(?:(\d+(?:\.\d+)?)억)?(?:(\d+(?:\.\d+)?)(천)?)?$/);
  if (!match || (!match[1] && !match[2])) return null;
  const eok = match[1] ? Number(match[1]) * 10000 : 0;
  const rest = match[2] ? Number(match[2]) * (match[3] ? 1000 : 1) : 0;
  const total = Math.round((eok + rest) * 100) / 100;
  return Number.isFinite(total) && total > 0 ? total : null;
}

const MONEY = '(\\d+(?:\\.\\d+)?억\\s*\\d*(?:\\.\\d+)?천?|\\d[\\d,]*(?:\\.\\d+)?천?)\\s*(?:만원?)?';

// Amounts that are not the price: "관리비 월 5만" and the "3월 15일" of a move-in date.
function priceText(text) {
  return text
    .replace(/관리비\s*:?\s*(?:월\s*)?\d+(?:\.\d+)?\s*(?:만원?)?(?:\s*[-~～]\s*\d+(?:\.\d+)?\s*(?:만원?)?)?/g, ' ; ')
    .replace(/(?<![\d.,/억])(?:1[0-2]|[1-9])월(?!세)(?:\s*\d{1,2}\s*일)?/g, ' ; ');
}

function transaction(text) {
  const found = ['월세', '전세', '매매'].filter(word => text.includes(word));
  if (found.length === 1) return found[0];
  if (found.length > 1) return null;
  if (/보증금[^\n]*월(?:세|\s*\d)/.test(text) || /\d\s*\/\s*\d/.test(text) && /월/.test(text)) return '월세';
  if (/^\s*\d+(?:\.\d+)?억(?:\s*\d+천?)?\s*\/\s*\d+(?:\.\d+)?\s*(?:만원?)?\s*$/.test(text)) return '월세';
  return null;
}

function prices(text, tx) {
  const out = {};
  // "4억~5억" has no single price, so the admin types it.
  if (/[\d억천만원]\s*[~～]\s*\d/.test(text)) return out;
  // Not a floor ("12/25층") or a date ("2008/09/30").
  const slash = text.match(new RegExp(`(?<![\\d/.])${MONEY}\\s*/\\s*${MONEY}(?![\\d/.]|\\s*층)`));
  // Stop at the full amount (not "1" of "1억"), and skip "12/25층".
  const notFloor = '(?![\\d억천.])(?!\\s*/\\s*\\d)(?!\\s*층)';
  const deposit = text.match(new RegExp(`보(?:증금)?\\s*:?\\s*${MONEY}${notFloor}`));
  const rent = text.match(new RegExp(`월(?:세|\\s*차임)?\\s*:?\\s*${MONEY}${notFloor}`));
  if (tx === '월세') {
    // "1000/80" is the most explicit form brokers use, so it wins.
    if (slash) {
      out.deposit = parseManwon(slash[1]);
      out.rent = parseManwon(slash[2]);
    } else {
      if (deposit) out.deposit = parseManwon(deposit[1]);
      if (rent) out.rent = parseManwon(rent[1]);
    }
  } else if (tx === '전세') {
    const value = text.match(new RegExp(`(?:전세|보증금)\\s*:?\\s*${MONEY}`));
    if (value) out.deposit = parseManwon(value[1]);
  } else if (tx === '매매') {
    const value = text.match(new RegExp(`(?:매매가?|매가)\\s*:?\\s*${MONEY}`));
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

function location(text) {
  const line = text.split(/\n|,|·/).find(part => /(잠실|신천|송파)동(?![가-힣])/.test(part));
  if (!line) return null;
  const start = line.search(/서울|송파구|(잠실|신천|송파)동/);
  const cleaned = line.slice(start)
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
  if (area) fields.area = Number(area[1]);

  const use = USES.find(([pattern]) => pattern.test(flat));
  if (use) fields.use = use[1];

  const floor = flat.match(/(-?\d+)\s*층?\s*\/\s*(?:총\s*)?(\d+)\s*층/)
    ?? flat.match(/(?:해당\s*층|층수)\s*:?\s*(-?\d+)\s*층?\s*\(?\s*총\s*(\d+)\s*층/)
    ?? flat.match(/(-?\d+)\s*층\s*\(\s*총\s*(\d+)\s*층\s*\)/);
  if (floor && Number(floor[1]) !== 0 && Number(floor[1]) <= Number(floor[2])) {
    fields.floor = Number(floor[1]);
    fields.total_floors = Number(floor[2]);
  }

  const rooms = flat.match(/방\s*:?\s*(\d+)\s*개?/) ?? flat.match(/(\d+)\s*룸/);
  if (rooms) fields.rooms = Number(rooms[1]);
  const baths = flat.match(/(?:욕실|화장실)\s*:?\s*(\d+)\s*개?/) ?? flat.match(/(\d+)\s*(?:욕실|화장실)/);
  if (baths) fields.baths = Number(baths[1]);

  const direction = flat.match(new RegExp(`(${DIRECTIONS.join('|')})향`));
  if (direction) {
    fields.direction = `${direction[1]}향`;
    const basis = flat.match(/(거실|안방|주방)\s*(?:창\s*)?기준/);
    if (basis) fields.direction_basis = basis[1];
  }

  const approved = flat.match(new RegExp(`(?:사용\\s*승인일?|준공일?)\\s*:?\\s*${DATE}`));
  if (approved) {
    const iso = isoDate(approved[1], approved[2], approved[3]);
    if (iso) fields.approved_on = iso;
  }

  const parking = flat.match(/주차\s*(?:대수|가능)?\s*:?\s*(\d+)\s*대(?!\s*\.\d)/);
  if (parking && !/주차[^0-9]*\d+\.\d/.test(flat)) fields.parking = Number(parking[1]);
  else if (/주차\s*(불가|없음|안\s*됨)/.test(flat)) fields.parking = 0;

  if (!/즉시\s*입주\s*(?:불가|어려움)|즉시\s*입주할\s*수\s*없/.test(flat) && /즉시\s*입주|입주\s*(?:가능일?)?\s*:?\s*즉시/.test(flat)) fields.move_in = '즉시';
  else {
    const moveIn = flat.match(new RegExp(`입주(?:\\s*가능일?)?\\s*:?\\s*${DATE}`)) ?? flat.match(new RegExp(`${DATE}\\s*(?:이후\\s*)?입주`));
    if (moveIn) {
      const iso = isoDate(moveIn[1], moveIn[2], moveIn[3]);
      if (iso) fields.move_in = iso;
    }
  }

  if (/관리비\s*:?\s*(없음|무)/.test(flat)) {
    fields.fee = 0;
    fields.fee_basis = '관리비 없음';
  } else {
    const fee = flat.match(/관리비\s*:?\s*(?:월\s*)?(\d+(?:\.\d+)?)(?:\s*만원?|(?=\s*$|\s*[,;·]|\s+(?:주차|입주|방|욕실|전용|공급|보증금|월세)))(?![\d.원]|\s*[-~～]|\s*\d+(?:\.\d+)?천)/);
    if (fee) fields.fee = Number(fee[1]);
  }

  Object.assign(fields, prices(money, tx));
  return { tx, fields };
}
