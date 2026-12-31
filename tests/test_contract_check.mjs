import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkContract, expectedEnds, formatWon, parseAmount, parseDate, parseMoney, parsePeriod, paymentAmounts} from '../public/jamsilsari/js/contractCheck.mjs';

const filled = {
  total:'3억5천', totalWords:'금 삼억오천만원정', down:'3500만', middle:'', balance:'3억 1500만',
  signed:'2024-02-27', balanceDate:'2024-02-29', start:'2024-02-29', end:'2025-02-28', period:'12',
};
const check = (changes={}, type='lease') => checkContract(type,{...filled,...changes});

test('원, 쉼표, 혼용 표기와 한글 금액을 같은 원 단위로 읽어요', () => {
  for (const text of ['350,000,000','3억5천','3억 5천만원','3.5억','３억 ５,０００만 원','금 삼억 오천만 원정']) {
    assert.equal(parseAmount(text),350_000_000,text);
  }
  assert.equal(parseAmount('3억5천 원'),300_005_000);
  assert.equal(parseAmount('0'),0);
  assert.equal(formatWon(350_000_000),'3억 5,000만 원');
  assert.equal(formatWon(350_000_125n),'3억 5,000만 125 원');
  assert.deepEqual(parseMoney('350,000,000 (삼억오천만원)'),{value:350_000_000,alternate:350_000_000});
  for (const text of ['', ' ', '없음','35,00', '1.01원', '-1', '계좌350000000','9007199254740992']) assert.equal(parseAmount(text),null,text);
});

test('합계와 적힌 값의 차이를 정확하게 보여 줘요', () => {
  assert.deepEqual(check(),[]);
  const [less] = check({balance:'3억 1400만'});
  assert.equal(less.code,'PAYMENT_SUM');
  assert.deepEqual(less.fields,['total','down','middle','balance']);
  for (const text of ['3억 4,900만 원','3억 5,000만 원','100만 원 적어요','중도금 칸이 비어서']) assert.ok(less.message.includes(text));
  const [more] = check({middle:'100만', middleDate:'2024-02-28'});
  assert.match(more.message,/100만 원 많아요/);
  assert.equal(check({totalWords:'삼억원'})[0].code,'AMOUNT_WORD_DIGIT');
  const max = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(paymentAmounts(max,[max,null,max]),{sum:2n*BigInt(max),difference:BigInt(max)});
});

test('빈 선택 칸은 없음, 잘못 적은 선택 칸은 검사 생략으로 다뤄요', () => {
  assert.deepEqual(check({totalWords:' ', middle:'없음', middleDate:'', period:''}),[]);
  const skipped = check({middle:'잘못 적었어요',down:'',totalWords:'삼억원',start:''});
  assert.ok(skipped.some(f => f.code==='AMOUNT_WORD_DIGIT'));
  assert.ok(!skipped.some(f => f.code==='PAYMENT_SUM'));
  assert.ok(skipped.some(f => f.fields.includes('start') && f.message.includes('기간과 임대 날짜')));
  assert.ok(check({middle:'0'}).some(f => f.code==='MISSING' && f.fields.includes('middleDate')));
  assert.ok(check({period:'',customPeriod:true}).some(f => f.code==='MISSING' && f.fields.includes('period')));
  assert.ok(checkContract('sale',{}).every(f => f.level==='check' && f.code==='MISSING'));
});

test('날짜 일부를 못 읽어도 나머지 날짜의 순서는 봐요', () => {
  const issues = check({signed:'2024-03-01', middleDate:'2024-02-30'});
  assert.ok(issues.some(f => f.code==='INVALID' && f.fields.includes('middleDate')));
  assert.ok(issues.some(f => f.code==='DATE_ORDER' && f.fields.join(',')==='signed,balanceDate'));
  assert.deepEqual(check({signed:'', middleDate:'2024-03-01'}).map(f => f.code),['MISSING','DATE_ORDER']);
  assert.deepEqual(check({signed:'2024-02-29'}),[]);
  assert.equal(check({end:'2024-02-28'})[0].code,'PERIOD_ORDER');
});

test('윤년, 월말, 기간을 더한 날과 하루 전을 모두 받아요', () => {
  assert.deepEqual(parseDate('2024년 2월 29일'),{value:'2024-02-29',invalid:false});
  assert.equal(parseDate('19000229').invalid,true);
  assert.equal(parseDate('2000.02.29.').invalid,false);
  assert.equal(parseDate('0000-01-01').invalid,true);
  assert.equal(parseDate('2024/05-06'),null);
  assert.deepEqual(expectedEnds('2024-02-29',12),['2025-02-28','2025-02-27']);
  assert.deepEqual(expectedEnds('2024-01-31',1),['2024-02-29','2024-02-28']);
  assert.deepEqual(check({end:'2025-02-27'}),[]);
  assert.deepEqual(check({period:'24',end:'2026-02-28'}),[]);
  assert.deepEqual(check({period:'24',end:'2026-02-27'}),[]);
  assert.equal(check({end:'2025-03-01'})[0].code,'PERIOD_MISMATCH');
  assert.equal(parsePeriod('1년 6개월'),18);
  assert.equal(parsePeriod('0'),null);
});

test('매매는 임대 칸을 보지 않고 월세는 보증금 합계에 넣지 않아요', () => {
  assert.deepEqual(check({start:'',end:'잘못 적었어요',period:'0',rent:'잘못 적었어요'},'sale'),[]);
  assert.deepEqual(check({rent:'100만'},'rent'),[]);
  assert.deepEqual(check({},'rent').map(f => f.fields),[['rent']]);
});

test('a date that is not on the calendar is named as such', () => {
  const issues = check({signed:'2024-02-30'});
  assert.ok(issues.some(issue => issue.fields.includes('signed') && issue.message.includes('달력에 없어요')));
});
