import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkNotes, splitNotes} from '../public/js/adminContractNotes.mjs';

const codes = (text, kind='lease') => checkNotes(kind,text).map(f => f.code);
const flagged = {
  MOVE_IN:['임차인은 전입신고를 하지 않는다.','임대인의 요청이 있을 때까지 전입신고를 보류한다.','임대인의 대출 실행을 위해 일시적으로 전출하기로 한다.'],
  RENEWAL:['임차인은 계약갱신요구권을 행사하지 않는다.','본 계약은 갱신이 불가능한 조건으로 체결한다.','임차인은 갱신요구권을 포기한다.'],
  NEXT_TENANT:['보증금은 다음 임차인이 입주한 후 반환한다.','새로운 세입자가 구해질 때까지 보증금 반환을 유예한다.'],
  REPAIR:['입주 후 발생하는 모든 수리는 임차인이 부담한다.','노후로 인한 설비 교체비도 임차인이 부담한다.','식기세척기는 작동 여부 확인이 안 되고 수리 또한 안해주기로 함.'],
  RAISE:['매년 임대료를 자동으로 10퍼센트 인상한다.','임대인은 시세에 따라 언제든지 보증금을 올릴 수 있다.'],
  PENALTY:['특약을 하나라도 위반하면 지급금 전액을 몰수한다.','위약금과 실제 손해 전액을 중복하여 지급한다.'],
  ACCOUNT:['계약금은 소유자의 가족 명의 계좌로 송금한다.','견본은행 000-00-0000-000 홍가상(예금주)'],
  LOAN:['임대인은 전세자금대출에 협조한다.'],
  GUARANTEE:['임차인은 전세금 반환보증보험에 가입하는데 적극 협조하기로 한다.'],
};
test('each kind of clause is found', () => {
  for (const [code,lines] of Object.entries(flagged)) for (const line of lines) assert.ok(codes(line).includes(code),`${code}: ${line}`);
  assert.ok(codes('월세를 한 번이라도 연체하면 즉시 계약을 해지한다.','rent').includes('ARREARS'));
  assert.ok(codes('현 시설 상태 매매로 모든 하자에 대해 매도인은 면책된다.','sale').includes('DEFECT'));
});
test('ordinary clauses are left alone', () => {
  for (const line of [
    '임차인은 입주 즉시 전입신고를 진행한다.','임대인은 임차인의 전입신고 및 확정일자 취득에 협조한다.',
    '계약 종료일에 주택 인도와 동시에 보증금을 반환한다.','임차인은 현장 답사 후 현 시설 상태에서 임대차 한다.',
    '계약기간 중 사소한 하자는 임차인이 수리하고, 보일러나 누수에 관한 하자는 임대인이 수리하기로 한다.',
    '대출이 거절되면 계약을 해제하고 계약금을 반환한다.','반환보증 가입이 거절되면 계약을 해제하고 지급금 전액을 반환한다.',
    '임대인은 잔금일 기준까지 관리비와 공과금을 정산해주기로 한다.','임차인은 계약만기 2~3개월전부터 매매 또는 임대에 적극 협조하기로 한다.',
    '임대인이 계약을 해제하면 계약금의 배액을 상환한다.','반려동물은 키우지 않기로 한다.']) assert.deepEqual(codes(line),[],line);
});
test('wrapped lines stay with their number and every finding has a question and a source', () => {
  assert.deepEqual(splitNotes('1.첫 줄\n이어진 줄\n2. 다음\n3.5% 이내'),[{number:1,text:'첫 줄 이어진 줄'},{number:2,text:'다음 3.5% 이내'}]);
  const [one] = checkNotes('lease','4. 임차인은 전입신고를\n하지 않는다.');
  assert.match(one.where,/^특약 4번/u);
  for (const f of Object.values(flagged).flat().flatMap(line => checkNotes('lease',line))) assert.ok(f.ask && f.law && f.written);
});
