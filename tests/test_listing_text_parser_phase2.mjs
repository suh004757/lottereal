import test from 'node:test';
import assert from 'node:assert/strict';
import { parseListingText } from '../public/js/listingTextParser.mjs';

// Synthetic broker copy, chat notes and malformed inputs; no personal data.
const families = [
  ['직방 형식', n => `매물 상세\n거래 유형\n월세 ${1000+n}/${80+n}\n전용면적 ${50+n}㎡\n방 2개\n욕실 1개\nB1/5층`, n => ['월세', {deposit:1000+n,rent:80+n,area:50+n,rooms:2,baths:1,floor:-1,total_floors:5}]],
  ['다방 형식', n => `상세 정보\n전세가 ${2+n}억\n공급면적 ${90+n}㎡\n전용면적 ${60+n}m²\n사용 승인일 2012.02.29\n아파트`, n => ['전세',{deposit:(2+n)*10000,area:60+n,approved_on:'2012-02-29',use:'공동주택(아파트)'}]],
  ['카톡 월세', n => `보증금 ${1300+n}\t월 ${75+n}  관리비 없음`, n => ['월세',{deposit:1300+n,rent:75+n,fee:0,fee_basis:'관리비 없음'}]],
  ['상세 매매 원 금액', n => `매매가 ${(500+n).toLocaleString('en-US')},000,000 원\r\n매물 특징\n오피스텔`, n => ['매매',{price:(500+n)*100,use:'업무시설(오피스텔)'}]],
  ['반지하 명시', n => `반지하(단층)\n전용 ${30+n}㎡\n층수: -1/${4+n}층`, n => [null,{area:30+n,floor:-1,total_floors:4+n}]],
  ['옥탑 층 미확정', n => `옥탑\n총 ${3+n}층\n전용 ${20+n}㎡`, n => [null,{area:20+n}]],
  ['복층 범위', n => `복층 ${3+n}~${4+n}층 / ${8+n}층`, () => [null,{}]],
  ['복층 공급만', n => `복층\n공급 ${47+n}㎡\n전용 미확인`, () => [null,{}]],
  ['날짜 이후', n => `입주 가능일: 2028. 0${n+1}. 15 이후`, n => [null,{move_in:`2028-0${n+1}-15`}]],
  ['날짜 이전', n => `입주일: 2028-0${n+1}-15 이전 협의`, () => [null,{}]],
  ['날짜 범위', n => `입주 2028-0${n+1}-15부터 20일까지 협의`, () => [null,{}]],
  ['반올림된 전용', n => `전용 ${20+n}㎡ 내외`, () => [null,{}]],
  ['전용 범위', n => `전용 ${30+n}~${35+n}㎡`, () => [null,{}]],
  ['범위 방', n => `방 ${2+n}~${3+n}개`, () => [null,{}]],
  ['범위 욕실', n => `욕실 ${1+n}-${2+n}개`, () => [null,{}]],
  ['범위 주차', n => `주차 ${1+n}대~${2+n}대`, () => [null,{}]],
  ['기간이 섞인 가격', n => `월세 ${70+n}만원\n계약기간 12/24개월`, n => ['월세',{rent:70+n}]],
  ['다른 지역 방향 언급', n => `전용 ${40+n}㎡\n동향 또는 남향`, n => [null,{area:40+n}]],
  ['가격 불확실', n => `매매가 ${4+n}억 내외`, () => ['매매',{}]],
  ['유형 설명 상충', n => `전용 ${30+n}㎡\n오피스텔 또는 아파트`, n => [null,{area:30+n}]],
];

test('fee expressed as a from/to range stays blank', () => {
  assert.deepEqual(parseListingText('관리비 10만원에서 13만원'), {tx:null, fields:{}});
});

for (const [label, input, expected] of families) {
  for (let n = 0; n < 5; n++) {
    test(`phase 2: ${label} ${n+1}`, () => {
      const [tx, fields] = expected(n);
      assert.deepEqual(parseListingText(input(n)), {tx, fields});
    });
  }
}

test('a number after 억 joins the price only when it reads as money', () => {
  const cases = [
    ['전세 2억 3/15층 남향', { deposit: 20000 }], ['매매 20억 3/15층', { price: 200000 }], ['전세 2억 5층', { deposit: 20000 }],
    ['매매 12억 101동', { price: 120000 }], ['매매 12억 84㎡', { price: 120000 }], ['매매 12억 114.5㎡', { price: 120000 }],
    ['전세 2억 3룸', { deposit: 20000 }], ['매매 12억 25평', { price: 120000 }],
    ['매매 12억 5천 7/20층', { price: 125000 }], ['매매 12억 5000', { price: 125000 }], ['매매 12억 500', { price: 120500 }],
    ['월세 1억/50 3/15층', { deposit: 10000, rent: 50 }], ['월세 1억 50 3/15층', {}], ['월세 1억 50만', {}],
  ];
  for (const [text, expected] of cases) {
    const { price, deposit, rent } = parseListingText(text).fields;
    assert.deepEqual(Object.fromEntries(Object.entries({ price, deposit, rent }).filter(([, v]) => v !== undefined)), expected, text);
  }
});

test('the address ends where price or features begin', () => {
  const cases = [
    ['잠실동 아파트 전세 2억 3/15층 남향 방3 욕실2', '잠실동'],
    ['송파구 잠실동 잠실엘스 101동 1203호 84㎡ 매매 25억', '송파구 잠실동 잠실엘스 101동'],
    ['서울시 송파구 송파동 12-3 2층 월세 1000/60', '서울시 송파구 송파동 12-3'],
    ['서울 송파구 신천동 7-22 파크리오', '서울 송파구 신천동 7-22 파크리오'],
  ];
  for (const [text, expected] of cases) assert.equal(parseListingText(text).fields.location, expected, text);
});
