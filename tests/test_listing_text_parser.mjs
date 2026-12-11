import test from 'node:test';
import assert from 'node:assert/strict';
import { parseListingText, parseManwon } from '../public/js/listingTextParser.mjs';

test('만원 amounts in the shapes brokers write', () => {
  assert.equal(parseManwon('5억 5천'), 55000);
  assert.equal(parseManwon('5억5000'), 55000);
  assert.equal(parseManwon('1억'), 10000);
  assert.equal(parseManwon('2,500만원'), 2500);
  assert.equal(parseManwon('250'), 250);
  assert.equal(parseManwon('협의'), null);
});

test('a typical 월세 listing fills every field it states', () => {
  const { tx, fields } = parseListingText(`[월세] 서울 송파구 잠실동 40 리센츠 1203호
보증금 1억 / 월세 250
전용 84.97㎡, 12층/25층, 방3 욕실2, 남향(거실 기준)
관리비 25만원, 주차 1대, 즉시입주
사용승인 2008.09.30 아파트`);
  assert.equal(tx, '월세');
  assert.deepEqual(fields, {
    location: '서울 송파구 잠실동 40 리센츠',
    area: 84.97, use: '공동주택(아파트)', floor: 12, total_floors: 25, rooms: 3, baths: 2,
    direction: '남향', direction_basis: '거실', approved_on: '2008-09-30', parking: 1,
    move_in: '즉시', fee: 25, deposit: 10000, rent: 250,
  });
});

test('전세 and 매매 read their own price; slash shorthand works for 월세', () => {
  assert.deepEqual(parseListingText('송파구 신천동 전세 5억 5천 오피스텔').fields,
    { location: '송파구 신천동 전세 5억 5천', use: '업무시설(오피스텔)', deposit: 55000 });
  assert.equal(parseListingText('잠실동 매매가 23억 아파트').fields.price, 230000);
  assert.deepEqual(parseListingText('송파동 빌라 월세 1000/80').fields.deposit, 1000);
  assert.equal(parseListingText('송파동 빌라 월세 1000/80').fields.rent, 80);
});

test('unit numbers never reach the public 소재지, other dongs are not filled', () => {
  assert.equal(parseListingText('서울 송파구 잠실동 22 엘스 105동 1502호 월세').fields.location, '서울 송파구 잠실동 22 엘스 105동');
  assert.equal(parseListingText('송파구 가락동 12 월세').fields.location, undefined);
});

test('ambiguous or invalid values are left for the admin', () => {
  const { fields } = parseListingText('잠실동 주차 세대당 1.2대, 준공 2008년 9월, 13층/12층, 34평');
  assert.equal(fields.parking, undefined);
  assert.equal(fields.approved_on, undefined);
  assert.equal(fields.floor, undefined);
  assert.equal(fields.area, undefined);
  assert.deepEqual(parseListingText('관리비 없음').fields, { fee: 0, fee_basis: '관리비 없음' });
  assert.equal(parseListingText('입주가능일 2027.1.15').fields.move_in, '2027-01-15');
  assert.equal(parseListingText('사용승인 2026.02.31').fields.approved_on, undefined);
});

test('the 1000/80 shorthand ignores floors and dates', () => {
  const { fields } = parseListingText('잠실동 아파트 월세 12/25층 사용승인 2008/09/30');
  assert.equal(fields.deposit, undefined);
  assert.equal(fields.rent, undefined);
  assert.equal(fields.floor, 12);
  assert.equal(fields.approved_on, '2008-09-30');
});

// Entirely synthetic snippets, no real addresses or contact details.
const variants = [
  ['억천 slash', '3억5천/120', '월세', { deposit: 35000, rent: 120 }],
  ['separate monthly labels', '보증금 1억 월 80 관리비 15', '월세', { deposit: 10000, rent: 80, fee: 15 }],
  ['exclusive area with 평 note', '전용 59.9㎡(24평)', null, { area: 59.9 }],
  ['floor shorthand', '12/25층', null, { floor: 12, total_floors: 25 }],
  ['immediate move-in', '즉시입주', null, { move_in: '즉시' }],
  ['supply and exclusive', '공급 82㎡ / 전용 59㎡', null, { area: 59 }],
  ['explicit 공급 only', '공급면적 82㎡', null, {}],
  ['room count variants', '3룸 / 욕실 2개', null, { rooms: 3, baths: 2 }],
  ['ambiguous numeric pair', '1000/80', null, {}],
  ['conflicting alternatives', '전세 4억 또는 월세 2억/70', null, {}],
  ['approximate exclusive area', '전용 24평', null, {}],
  ['negated availability', '즉시입주 불가, 일정 협의', null, {}],
  ['monthly fee range', '관리비 15~20만원', null, {}],
  ['monthly fee range with units', '관리비 15만원~20만원', null, {}],
  ['fee with a 천원 part', '월세 1000/80 관리비 15만 5천원', '월세', { deposit: 1000, rent: 80 }],
  ['move-in month is not rent', '월세 보증금 1000만 3월 15일 입주', '월세', { deposit: 1000 }],
  ['move-in month is not a lease type', '보증금 1억 3월 15일 입주', null, {}],
  ['move-in month next to real rent', '보증금 1억 월 80 12월 20일 입주', '월세', { deposit: 10000, rent: 80 }],
  ['monthly fee is not rent', '월세 보증금 1000만원 관리비 월 5만원', '월세', { deposit: 1000, fee: 5 }],
  ['price range', '전세보증금 4억~5억', '전세', {}],
  ['deposit range', '월세 1000~2000/80', '월세', {}],
];
for (const [label, input, tx, fields] of variants) {
  test(`synthetic: ${label}`, () => assert.deepEqual(parseListingText(input), { tx, fields }));
}
