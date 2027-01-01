// Finished ad texts from what is already stored about a listing. Nothing is invented: a missing value is reported, not written.
import {formatManwonAmount} from './utils/propertyPrice.mjs';

export const OFFICE = [
  ['사무소명','롯데공인중개사사무소'],['개업공인중개사','서봉현'],
  ['중개사무소 등록번호','11710-2018-00141'],['사무소 소재지','서울특별시 송파구 백제고분로27길 27 101호'],
  ['사무소 대표전화','0507-1402-5055'],
];
const present = v => typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
// Only public-copy fields are projected. Free text still requires human review;
// discard lines that look like private details or match known private values.
export function publicText(value, item, joint) {
  const known = [item.contact_name,item.contact_phone,item.contact_email,item.address,
    item.owner_name,item.owner_phone,item.internal_memo,joint?.source_office,joint?.source_phone,joint?.memo]
    .map(present).filter(Boolean);
  return present(value).normalize('NFKC').split(/\r?\n/).filter(line => {
    const compact = line.replace(/\s/g,'').toLowerCase();
    return !known.some(v => compact.includes(v.normalize('NFKC').replace(/\s/g,'').toLowerCase())) &&
      !/(?:\d{1,5}\s*(?:동|호(?:실)?)(?![가-힣])|\d{2,4}\s*[-–/]\s*\d{2,4}|[\w.+-]+@[\w.-]+|(?:\d[\s().-]*){8,}|집주인|의뢰인|임대인|소유자|세입자|내부\s*메모|중개사무소|부동산|연락처)/u.test(line);
  }).join('\n').trim();
}

// The form writes the same facts into the description; the ad already lists them above.
const FACT_LINE = /^(?:용도 |층 -?\d|방 \d+, 욕실|방향 |주차 |관리비 )/u;
const plain = text => text.split('\n').map(line => line.replace(/^#{1,6}\s+/,'').replace(/^\s*[-*]\s+/,'- ').replace(/\*\*/g,'').trim())
  .filter(line => !FACT_LINE.test(line)).join('\n').replace(/\n{3,}/g,'\n\n').trim();
const number = v => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const won = v => number(v) === null ? '' : Number(v) === 0 ? '없음' : formatManwonAmount(v);
const today = now => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(now);

function priceLines(item) {
  const type = item.property_type;
  if (type === '매매') return [['매매가',won(item.price)]];
  if (type === '전세') return [['전세금',won(item.price ?? item.deposit)]];
  if (type === '월세') return [['보증금',won(item.deposit)],['월세',won(item.monthly_rent ?? item.price)]];
  return [['금액','']];
}

export function adTexts(item, terms = {}, joint = null, {link = '',now = new Date()} = {}) {
  const t = {...terms,area:terms.area ?? joint?.area,move_in:terms.move_in ?? joint?.move_in};
  const safe = value => publicText(value,item,joint);
  const place = present(t.location).replace(/\s*\S*\d+\s*호(?![가-힣]).*$/u,'');
  const floor = number(t.floor) !== null ? (t.floor < 0 ? `지하 ${-t.floor}층` : `${Number(t.floor)}층`) : present(t.floor_band);
  const move = present(t.move_in), dated = /^\d{4}-\d{2}-\d{2}$/.test(move);
  const passed = dated && move < today(now);
  const moveText = !move || passed ? '' : dated ? `${Number(move.slice(0,4))}년 ${Number(move.slice(5,7))}월 ${Number(move.slice(8))}일` : move;
  const fee = t.fee_basis === '관리비 없음' ? '없음' : number(t.fee) !== null && t.fee_basis !== '사용량에 따라 부과' ? won(t.fee) : present(t.fee_basis);
  const sale = ['매매','전세','월세'].includes(item.property_type) ? item.property_type : '';
  const prices = priceLines(item);
  const facts = [
    ['소재지',place],['종류',present(t.use)],['거래',sale],...prices,['관리비',fee],
    ['전용면적',number(t.area) > 0 ? `${Number(t.area)}㎡ (약 ${(Number(t.area) / 3.3058).toFixed(1)}평)` : ''],
    ['층',floor && number(t.total_floors) ? `${floor} / 총 ${Number(t.total_floors)}층` : ''],
    ['방·욕실',number(t.rooms) !== null && number(t.baths) !== null ? `방 ${Number(t.rooms)}개, 욕실 ${Number(t.baths)}개` : ''],
    ['방향',present(t.direction) ? `${present(t.direction)}${present(t.direction_basis) ? ` (${present(t.direction_basis)})` : ''}` : ''],
    ['주차',number(t.parking) === null ? '' : Number(t.parking) === 0 ? '없음' : `${Number(t.parking)}대${present(t.parking_basis) ? ` (${present(t.parking_basis)})` : ''}`],
    ['사용승인일',present(t.approved_on)],['입주 가능일',moveText],
  ];
  const missing = facts.filter(([,value]) => !value).map(([name]) => name === '입주 가능일' && passed ? '입주 가능일 (적힌 날짜가 지났습니다)' : name);
  const title = safe(item.title), description = plain(safe(item.description));
  const lines = rows => rows.filter(([,value]) => value).map(([name,value]) => `${name}: ${value}`).join('\n');
  const officeText = lines(OFFICE);
  const join = parts => parts.filter(Boolean).join('\n\n');
  const pick = names => facts.filter(([name]) => names.includes(name));
  const phone = OFFICE.find(([name]) => name === '사무소 대표전화')[1];
  return {missing,texts:{
    portal:join([title,description,`[매물 정보]\n${lines(facts)}`,`[중개사무소]\n${officeText}`]),
    naver:join([[title,prices.filter(([,value]) => value).map(pair => pair.join(' ')).join(', ')].filter(Boolean).join(' '),
      facts.filter(([name,value]) => value && ['전용면적','층','방·욕실','방향','입주 가능일'].includes(name)).map(([name,value]) => name === '입주 가능일' ? `입주 ${value}` : value).join(', '),description]),
    kakao:join([`안녕하세요, 롯데공인중개사사무소입니다.\n문의하신 집 정보를 보내 드립니다.`,title,
      lines(pick(['소재지','거래','매매가','전세금','보증금','월세','관리비','전용면적','층','방·욕실','입주 가능일'])),
      link ? `사진과 자세한 내용\n${link}` : '',`집을 보고 싶으시면 편한 시간을 알려 주세요.\n전화: ${phone}`]),
  }};
}
