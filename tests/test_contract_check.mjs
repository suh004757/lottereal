import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readEntry, readNotes} from '../public/jamsilsari/js/contractReader.mjs';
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
  for (const text of ['3억 4,900만 원','3억 5,000만 원']) assert.ok(less.written.includes(text));
  assert.ok(less.suggest.includes('100만 원 모자라요') && less.suggest.includes('3억 1,500만 원'));
  const [more] = check({middle:'100만', middleDate:'2024-02-28'});
  assert.match(more.suggest,/100만 원 많아요/);
  assert.equal(check({totalWords:'삼억원'})[0].code,'AMOUNT_WORD_DIGIT');
  const max = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(paymentAmounts(max,[max,null,max]),{sum:2n*BigInt(max),difference:BigInt(max)});
});

test('빈 선택 칸은 없음, 잘못 적은 선택 칸은 검사 생략으로 다뤄요', () => {
  assert.deepEqual(check({totalWords:' ', middle:'없음', middleDate:'', period:''}),[]);
  const skipped = check({middle:'잘못 적었어요',down:'',totalWords:'삼억원',start:''});
  assert.ok(skipped.some(f => f.code==='AMOUNT_WORD_DIGIT'));
  assert.ok(!skipped.some(f => f.code==='PAYMENT_SUM'));
  assert.ok(skipped.some(f => f.code==='MISSING' && f.fields.includes('start') && f.written.includes('임대 시작일')));
  assert.ok(check({middle:'0'}).some(f => f.code==='MISSING' && f.fields.includes('middleDate')));
  assert.ok(check({period:'',customPeriod:true}).some(f => f.code==='MISSING' && f.fields.includes('period')));
  assert.ok(checkContract('sale',{}).every(f => f.level==='check' && f.code==='MISSING'));
});

test('날짜 일부를 못 읽어도 나머지 날짜의 순서는 봐요', () => {
  const issues = check({signed:'2024-03-01', middleDate:'2024-02-30'});
  assert.ok(issues.some(f => f.code==='INVALID_DATE' && f.fields.includes('middleDate')));
  assert.ok(issues.some(f => f.code==='DATE_ORDER' && f.fields.join(',')==='signed,balanceDate'));
  assert.deepEqual(check({signed:'', middleDate:'2024-03-01'}).map(f => f.code),['DATE_ORDER','MISSING']);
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
  assert.ok(issues.some(issue => issue.fields.includes('signed') && issue.suggest.includes('달력에 없는')));
});

test('when the parts add up to one of two different totals, the finding says which', () => {
  const issues = check({totalWords:'삼억육천만원'});
  assert.deepEqual(issues.map(f => f.code),['AMOUNT_WORD_DIGIT']);
  assert.match(issues[0].suggest,/더하면 3억 5,000만 원/u);
  assert.deepEqual(check({total:'3억6천'}).map(f => f.code),['AMOUNT_WORD_DIGIT']);
});

const page = (number,lines) => lines.flatMap(([y,...cells]) => cells.map(([x,text]) => ({page:number,x,y,w:text.replace(/ /gu,'').length*10+(text.match(/ /gu)?.length ?? 0)*4,h:10,text})));
const sheet = (changes={}) => {
  const v = {box:'☑ 전세  ☐ 월세',words:'이억일천만',digits:'210,000,000',end:'2029년 03월 01일',note:'관리비는 별도로 납부한다.',...changes};
  return [...page(1,[
    [20,[40,'부동산(주거용) 임대차 전자계약서']],[40,[40,v.box]],
    [60,[40,'소재지'],[120,'서울특별시 견본구 견본동 1 가상아파트 1동 1호']],
    [100,[40,'보증금'],[120,`금 ${v.words}`],[300,`원정 (₩ ${v.digits} 원)`]],
    [120,[40,'계약금'],[120,'금 일천만'],[300,'원정은 계약시에 지불하고 영수함.']],
    [140,[40,'잔금'],[120,'금 이억'],[300,'원정은 2027년 03월 02일에 지불한다.']],
    [180,[40,'제 2 조 (존속기간) 임대인은 2027년 03월 02일까지 임차인에게 인도하며, 임대차 기간은 인도일로부터 '+v.end+'까지로 한다.']],
    [220,[40,'특약사항']],[240,[40,'[ 별지 참조 ]']],
  ]),...page(2,[[20,[40,'중개대상물 확인·설명서']],[60,[40,'잔금'],[120,'금 구천구백만원정']],[300,[400,'2027년 01월 12일']]]),
  ...page(3,[[20,[40,'※ 특약 사항']],[40,[40,'1.현 시설 상태에서 임대차 한다.']],[60,[40,`2.${v.note}`]],[80,[40,'4.잔금은 1,000,000원으로 본다.']]])];
};

test('an electronic lease is read without taking values from the attached sheet or the notes', () => {
  const {readable,type,entry,found} = readEntry(sheet());
  assert.equal(readable,true); assert.equal(type,'lease');
  assert.deepEqual({...entry},{total:'210,000,000',down:'10,000,000',balance:'200,000,000',totalWords:'210,000,000',balanceDate:'2027-03-02',start:'2027-03-02',end:'2029-03-01',signed:'2027-01-12'});
  assert.deepEqual(checkContract(type,entry),[]);
  assert.deepEqual(found.map(f => f.code),['NOTE_NUMBER']);
});

test('labels spread over their cell are still found', () => {
  const spread = sheet().flatMap(p => ['보증금','계약금','잔금'].includes(p.text) ? [...p.text].map((c,i) => ({...p,x:20+i*32,w:10,text:c})) : [p]);
  assert.deepEqual({...readEntry(spread).entry},{...readEntry(sheet()).entry});
});

test('notes under a heading written downwards never fill the form', () => {
  const lines = sheet().filter(p => p.page===1 && !['특약사항','[ 별지 참조 ]'].includes(p.text));
  const vertical = page(1,[[200,[40,'제 4 조 (계약의 해지) 임차인이 차임을 2기 연체하면 해지할 수 있다.']],[220,[40,'특'],[80,'1.월차임 ₩90,000원은 매월 선지급한다.']],[240,[40,'약'],[80,'3.잔금 100,000,000원은 따로 정한다.']]]);
  const {type,entry,found} = readEntry([...lines,...vertical]);
  assert.equal(type,'lease'); assert.equal(entry.balance,'200,000,000'); assert.equal(entry.rent,undefined);
  assert.deepEqual(found.map(f => f.code),['NOTE_RENT','NOTE_NUMBER']);
  assert.equal(readNotes([...lines,...vertical]),'1.월차임 ₩90,000원은 매월 선지급한다.\n3.잔금 100,000,000원은 따로 정한다.');
});

test('digits against words, monthly rent only in the notes, and a reversed period are found', () => {
  const digits = readEntry(sheet({digits:'220,000,000'}));
  assert.deepEqual(checkContract(digits.type,digits.entry).map(f => f.code),['AMOUNT_WORD_DIGIT']);
  assert.ok(readEntry(sheet({note:'월차임 ₩90,000원은 매월 선지급한다.'})).found.some(f => f.code==='NOTE_RENT' && f.written.includes('9만 원')));
  const ends = readEntry(sheet({end:'2027년 03월 01일'}));
  assert.deepEqual(checkContract(ends.type,ends.entry).map(f => f.code),['PERIOD_ORDER']);
});

test('a document without contract amounts is refused with nothing invented', () => {
  assert.deepEqual(readEntry(page(1,[[20,[40,'전세 계약 안내']],[40,[40,'잔금 3일 전에 등기부를 다시 보세요.']]])),{readable:false,type:null,entry:{},found:[]});
});
