import test from 'node:test';
import assert from 'node:assert/strict';
import { officePayload, registryArgs, officeStanding, orderQueue, queueLine, officeInviteLink, operatorVisitArgs, registryReviewReasons } from '../public/js/adminMemberOffices.mjs';

test('queue sorts by earliest notice and preserves the order of other records', () => {
  const rows = [{id:1}, {id:2,notice_received_at:'2026-12-20T00:00:00Z'}, {id:3,notice_received_at:'2026-12-19T00:00:00Z'}, {id:4}];
  assert.deepEqual(orderQueue(rows).map(r => r.id), [3,2,1,4]);
  assert.deepEqual(rows.map(r => r.id), [1,2,3,4]);
});

const office = {
  registration_no: '11710-2026-00001', office_name: '합성공인중개사사무소', address: '서울 송파구 합성로 1',
  representative: '합성대표', registered_phone: '02-000-0001', documents_checked: true, representative_checked: true
};

test('operator visit permits only dated evidence for the exact listing',()=>{
  const id='11111111-1111-4111-8111-111111111111', today='2026-12-19';
  const visit={visited_on:today,visitor:' 담당자 ',scope:' 현장 확인 '};
  assert.deepEqual(operatorVisitArgs(id,{...visit,internal:'discard'},today),{listing_id:id,visit:{visited_on:today,visitor:'담당자',scope:'현장 확인'}});
  for(const change of [{visited_on:'2026-02-30'},{visited_on:'2026-12-20'},{scope:' '},{visitor:'가'.repeat(31)}]) assert.throws(()=>operatorVisitArgs(id,{...visit,...change},today));
  assert.throws(()=>operatorVisitArgs('bad',visit,today));
});

test('registry review lists uncertain, stale and unresolved sanctions without classifying departed offices',()=>{
  const now=Date.parse('2026-12-19T00:00:00Z'), base={status:'active',registry_status:'영업',registry_checked_at:'2026-12-12T00:00:00Z'};
  assert.deepEqual(registryReviewReasons(base,now),[]);
  assert.match(registryReviewReasons(base,now+1).join(' '),/7일/);
  assert.match(registryReviewReasons({...base,registry_status:'미확인'},now).join(' '),/미확인/);
  assert.match(registryReviewReasons({...base,sanction_type:'업무정지',sanction_from:'2026-12-01',sanction_to:'2026-12-20'},now).join(' '),/처분/);
  assert.deepEqual(registryReviewReasons({...base,status:'left',registry_status:'미확인'},now),[]);
});

test('office payload needs both checks and the registered phone format', () => {
  assert.deepEqual(officePayload({ ...office, office_name: ' 합성공인중개사사무소 ' }).office_name, '합성공인중개사사무소');
  assert.throws(() => officePayload({ ...office, documents_checked: false }), /공공 기록/);
  assert.throws(() => officePayload({ ...office, representative_checked: false }), /대표자/);
  assert.throws(() => officePayload({ ...office, registered_phone: '010-1234-5678x' }), /전화번호/);
  assert.throws(() => officePayload({ ...office, registration_no: '1' }), /등록번호/);
});

test('registry args keep sanction fields together', () => {
  assert.deepEqual(registryArgs('o', { registry_status: '영업', source: 'land_seoul' }),
    { office_id: 'o', registry_status: '영업', source: 'land_seoul', sanction_type: null, sanction_from: null, sanction_to: null, note: null });
  assert.equal(registryArgs('o', { registry_status: '영업', source: 'land_seoul', note: ' 화면 값 영업중 ' }).note, '화면 값 영업중');
  assert.throws(() => registryArgs('o', { registry_status: '영업', source: 'land_seoul', sanction_from: '2026-12-01' }), /종류/);
  assert.throws(() => registryArgs('o', { registry_status: '영업', source: 'land_seoul', sanction_type: '업무정지' }), /시작일/);
  assert.throws(() => registryArgs('o', { registry_status: '영업', source: 'land_seoul', sanction_type: '업무정지', sanction_from: '2026-12-05', sanction_to: '2026-12-01' }), /종료일/);
  assert.throws(() => registryArgs('o', { registry_status: '영업중', source: 'land_seoul' }), /등록 상태/);
});

test('office standing mirrors the public rule', () => {
  const base = { status: 'active', registry_status: '영업', registry_checked_at: '2026-12-05T00:00:00Z', sanction_type: null };
  assert.equal(officeStanding(base, '2026-12-06').open, true);
  assert.match(officeStanding({ ...base, registry_checked_at: '2026-11-20T00:00:00Z' }, '2026-12-06').text, /7일/);
  assert.equal(officeStanding({ ...base, registry_status: '폐업' }, '2026-12-06').open, false);
  assert.equal(officeStanding({ ...base, status: 'suspended' }, '2026-12-06').open, false);
  const suspended = { ...base, sanction_type: '업무정지', sanction_from: '2026-12-01', sanction_to: '2026-12-31', sanction_reviewed_at: '2026-12-02T00:00:00Z' };
  assert.equal(officeStanding(suspended, '2026-12-06').open, false, 'review never clears an active suspension');
  assert.equal(officeStanding({ ...suspended, sanction_to: '2026-12-05' }, '2026-12-06').open, true);
  const fine = { ...base, sanction_type: '과태료', sanction_from: '2026-11-01', sanction_reviewed_at: null };
  assert.equal(officeStanding(fine, '2026-12-06').open, false);
  assert.equal(officeStanding({ ...fine, sanction_reviewed_at: '2026-12-02T00:00:00Z' }, '2026-12-06').open, true);
});

test('queue line flags deal-notice clocks and blocks resume', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const noticed = queueLine({ status: 'paused', status_source: 'authority_notice', status_reason: '통보', notice_received_at: '2026-12-04T10:00:00Z', open_reports: 0, last_confirmed_at: '2026-12-01T00:00:00Z' }, now);
  assert.equal(noticed.urgent, true);
  assert.equal(noticed.canResume, false);
  assert.match(noticed.text, /2026\. 12\. 4\..*통보받은 날부터 3일 이내/);
  assert.doesNotMatch(noticed.text, /72시간/);
  const reported = queueLine({ status: 'paused', status_source: 'report', status_reason: '허위·과장', notice_received_at: null, open_reports: 2, last_confirmed_at: '2026-12-01T00:00:00Z' }, now);
  assert.equal(reported.canResume, true);
  assert.match(reported.text, /신고 2건/);
  const stale = queueLine({ status: 'active', notice_received_at: null, open_reports: 0, last_confirmed_at: '2026-11-10T00:00:00Z' }, now);
  assert.match(stale.text, /재확인 필요/);
});

test('office invite link keeps the token in the fragment only', () => {
  const token = 'a'.repeat(48);
  const link = new URL(officeInviteLink(token, 'https://lottes.co.kr/admin/dashboard.html'));
  assert.equal(link.pathname, '/jamsilsari/office-invite.html');
  assert.equal(link.search, '');
  assert.equal(link.hash, `#${token}`);
  assert.throws(() => officeInviteLink('short', 'https://lottes.co.kr/'), /초대/);
});
