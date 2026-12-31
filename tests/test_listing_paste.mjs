import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseListingPaste, parseListingText, digitsFromSpeech} from '../public/js/listingTextParser.mjs';
import {COMPLEX_ADDRESSES as address} from '../public/jamsilsari/js/listingRequestForm.mjs';

const {complexes} = JSON.parse(readFileSync(new URL('../public/jamsilsari/data/complexes.json', import.meta.url)));
const apt = '공동주택(아파트)';
const villa = '공동주택(다세대)';
const examples = [
  ['엘스 33평 전세 11억 5천 15층 남향 3월초 입주 올수리 주차1대', '전세', '잠실엘스', {deposit:115000, location:address.잠실엘스, use:apt, floor:15, direction:'남향', parking:1}, ['33평','3월초']],
  ['사장님 안녕하세요~ 리센츠 24평 월세 내놓으려고요 보증금 1억에 250이요. 방3 화2 이고 관리비는 25만원정도 나와요. 2월 중순 이후 가능합니다', '월세', '리센츠', {location:address.리센츠, use:apt, deposit:10000, rent:250, rooms:3, baths:2, fee:25}, ['24평','대략','2월 중순 이후']],
  ['[매매] 파크리오 84타입 29억5천 / 25층중 12층 / 남동향 / 방3욕2 / 세안고 / 협의입주', '매매', '파크리오', {location:address.파크리오, use:apt, price:295000, floor:12, total_floors:25, direction:'남동향', rooms:3, baths:2, move_in:'협의'}, ['84타입','협의']],
  ['삼전동 투룸 빌라 전세 2억8천 3층 엘베있음 주차가능 반려동물 안됩니다 즉시입주', '전세', '삼전동', {location:'삼전동', use:villa, deposit:28000, floor:3, rooms:2, move_in:'즉시'}, ['주차 가능']],
  ['석촌동 원룸 1000/75 관리비7 2층/5층 풀옵션 바로입주가능', '월세', '석촌동', {location:'석촌동', deposit:1000, rent:75, fee:7, floor:2, total_floors:5, rooms:1, move_in:'즉시'}, []],
  ['트리지움 전용 59 매매 24억 고층 정남향 2027년 3월 15일 입주', '매매', '트리지움', {location:address.트리지움, use:apt, area:59, price:240000, direction:'남향', move_in:'2027-03-15'}, []],
  ['장미1차 전세 7억 급해요 집주인 직접 거주중 4월 이사', '전세', '잠실장미1차', {use:apt, deposit:70000}, ['주소','4월']],
];
const variations = [
  ['가격 앞뒤 줄바꿈', '엘스\n전세 5억 3천\n12층', '전세','잠실엘스',{location:address.잠실엘스,use:apt,deposit:53000,floor:12}],
  ['날짜 뒤 가격', '전세\n3월 2일 입주', '전세',undefined,{},['3월 2일']],
  ['가격에 붙은 평수', '전세 4억 24평', '전세',undefined,{deposit:40000},['24평']],
  ['전용 단위 생략', '전용면적: 34.7', null,undefined,{area:34.7}],
  ['전용 평 단위', '전용 24평', null,undefined,{},['24평']],
  ['타입 무변환', '84 타입(34평형)', null,undefined,{},['84 타입','34평형']],
  ['전용 근삿값', '전용 58 정도', null,undefined,{}],
  ['전용 복수', '전용 59㎡ / 전용 84㎡', null,undefined,{}],
  ['공급만', '공급 99㎡', null,undefined,{}],
  ['높이 역순', '20층 중 4층', null,undefined,{floor:4,total_floors:20}],
  ['높이 역순 오류', '4층 중 20층', null,undefined,{}],
  ['전체층만', '총 20층', null,undefined,{}],
  ['층 범위', '복층 3~4층', null,undefined,{}],
  ['층 소수', '1.5층', null,undefined,{}],
  ['협의만', '입주 일정 협의', null,undefined,{move_in:'협의'},['협의']],
  ['초순', '5월 초순 입주', null,undefined,{},['5월 초순']],
  ['슬래시 날짜', '월세 입주일 4/27', '월세',undefined,{},['4/27']],
  ['날짜 다른 월세', '삼전동 2028/04/27 입주', null,'삼전동',{location:'삼전동',move_in:'2028-04-27'}],
  ['윤년', '2028년 2월 29일 입주', null,undefined,{move_in:'2028-02-29'}],
  ['없는 날짜', '2027년 2월 29일 입주', null,undefined,{}],
  ['입주 부정', '바로 입주 가능하지 않음', null,undefined,{}],
  ['주차 대수 미정', '주차 가능', null,undefined,{},['주차 가능']],
  ['주차 대수 범위', '주차 1대~2대', null,undefined,{}],
  ['원룸', '원룸 남향', null,undefined,{rooms:1,direction:'남향'}],
  ['쓰리룸', '쓰리룸 / 화 2', null,undefined,{rooms:3,baths:2}],
  ['방 대안', '투룸 또는 방 3개', null,undefined,{}],
  ['욕실 범위', '욕2~3', null,undefined,{}],
  ['관리비 원', '관리비는 150,000원', null,undefined,{fee:15}],
  ['관리비 범위', '관리비는 15~20만원', null,undefined,{}],
  ['관리비 가산', '관리비 10만원 + 공용 5만원', null,undefined,{}],
  ['관리비 별도', '관리비 10만원 별도', null,undefined,{}],
  ['관리비 근사', '관리비가 10만원쯤', null,undefined,{fee:10},['대략']],
  ['거래 대안', '전세 3억 또는 월세 1000/80', null,undefined,{}],
  ['금액 범위', '전세 3억–4억', '전세',undefined,{}],
  ['다른 월세안', '월세 1000/80 또는 1500/120', '월세',undefined,{}],
  ['가격처럼 보이는 단위', '월세 1000/80평', '월세',undefined,{},['80평']],
  ['범위 아닌 실제 월세', '삼전동 1500/90 방2', '월세','삼전동',{location:'삼전동',deposit:1500,rent:90,rooms:2}],
  ['주소 없는 숫자쌍', '1500/90', null,undefined,{}],
  ['인근 단지', '엘스 인근 빌라 전세 2억', '전세',undefined,{use:villa,deposit:20000}],
  ['동 불일치', '신천동 엘스 전세 5억', '전세',undefined,{deposit:50000}],
  ['단지 둘', '엘스 리센츠 전세 5억', '전세',undefined,{deposit:50000}],
  ['도로 번호 접두사만', '올림픽로 990 전세 5억', '전세',undefined,{deposit:50000}],
  ['도로 주소 정확', '올림픽로 99 전세 5억', '전세','잠실엘스',{location:address.잠실엘스,use:apt,deposit:50000}],
  ['없는 승인일 추정 금지', '리센츠 사용승인 2008년', null,'리센츠',{location:address.리센츠,use:apt}],
  ['명시 승인일', '사용 승인일 2012.02.29', null,undefined,{approved_on:'2012-02-29'}],
  ['전화번호', '월세 010-0000-0000', '월세',undefined,{},[],true],
  ['동호수', '엘스 101동 1203호 전세 5억', '전세','잠실엘스',{location:address.잠실엘스,use:apt,deposit:50000},[],true],
  ['출입 번호', '엘스 전세 5억 출입 번호 #0000* 급매 최고 보장', '전세','잠실엘스',{location:address.잠실엘스,use:apt,deposit:50000},[],true],
  ['입주 날짜에서 연도 숫자가 다른 칸을 채우지 않음', '입주 2027.03.15', null,undefined,{move_in:'2027-03-15'}],
];

for (const [index, [text, tx, place, fields, notes]] of examples.entries()) {
  test(`제공 예시 ${index + 1}`, () => check(text, tx, place, fields, notes));
}
for (const [name, text, tx, place, fields, notes, removedPrivate] of variations) {
  test(name, () => check(text, tx, place, fields, notes, removedPrivate));
}
function check(text, tx, place, fields, notes = [], removedPrivate = false) {
  const result = parseListingPaste(text, complexes);
  assert.deepEqual({tx:result.tx, place:result.place, fields:result.fields, removedPrivate:result.removedPrivate}, {tx, place, fields, removedPrivate});
  for (const note of notes) assert.ok(result.notes.some(({message}) => message.includes(note)), note);
  assert.doesNotMatch(`${result.title} ${result.description}`, /급매|최고|보장|1203호|0000\*|010-/);
}

if (process.env.LISTING_PASTE_COMPARE) {
  const mapped = (result, after) => {
    const {tx, fields:f} = result;
    const fields = Object.keys(f).filter(key => key !== 'move_in' && (after || key !== 'rent'));
    if (tx) fields.push('transactionType');
    if (!after && tx === '월세' && f.rent != null) fields.push('monthlyRent');
    if (f.move_in === '즉시') fields.push('move_in_mode');
    if (/^\d{4}-/.test(f.move_in || '')) fields.push('move_in_mode', 'move_in_date');
    if (after) for (const key of ['title','description']) if (result[key]) fields.push(key);
    return fields.length;
  };
  console.log(JSON.stringify(examples.map(([text]) => [mapped(parseListingText(text), false), mapped(parseListingPaste(text, complexes), true)])));
}

test('does not take a wrong number from everyday phrasing', () => {
  const parse = text => parseListingPaste(text, complexes);
  assert.deepEqual([parse('삼전동 월세 500에 50 관리비 5만').fields.deposit, parse('삼전동 월세 500에 50 관리비 5만').fields.rent], [500, 50]);
  assert.equal(parseListingText('삼전동 월세 500에 50').fields.rent, undefined);
  assert.equal(parse('리센츠 월세 50에 500').fields.rent, undefined);
  const height = parse('장미2차 매매 32억 14층중 로얄층');
  assert.deepEqual([height.fields.floor, height.fields.total_floors], [undefined, 14]);
  assert.equal(parse('가락동 빌라 매매 4억 주차 2대중 1대').fields.parking, undefined);
  assert.equal(parse('가락동 빌라 매매 4억 방 2개였는데 3개로 개조').fields.rooms, undefined);
  for (const text of ['엘스 월세 5억/200 or 3억/280 협의', '파크리오 전세 11억에서 10억5천으로 내렸어요']) {
    const {fields, notes} = parse(text);
    assert.equal(fields.deposit, undefined, text);
    assert.ok(notes.some(({message}) => message.startsWith('금액을 하나로')), text);
  }
  assert.match(parse('엘스 전세 11억 5천 15층').description, /전세금 11억 5,000만원, 15층/);
});

test('dictated amounts and counts are read, and unclear ones are left alone', () => {
  const read = text => { const {tx,fields} = parseListingPaste(text); return {tx,...fields}; };
  const lease = read('잠실동 전세 삼억 오천만 원 방 세 개 욕실 두 개 십오층');
  assert.deepEqual([lease.tx,lease.deposit,lease.rooms,lease.baths,lease.floor],['전세',35000,3,2,15]);
  const rent = read('잠실동 월세 보증금 천만원에 월 팔십만원 방 하나');
  assert.deepEqual([rent.tx,rent.deposit,rent.rent,rent.rooms],['월세',1000,80,1]);
  assert.equal(read('삼전동 빌라 매매 오억 오천').price,55000);
  assert.equal(digitsFromSpeech('석촌동 보증금 이천에 구십'),'석촌동 보증금 이천에 구십');
  assert.equal(digitsFromSpeech('잠실 일대 수천만원 방 세입자 이사층 층간소음'),'잠실 일대 수천만원 방 세입자 이사층 층간소음');
});
