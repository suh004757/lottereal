import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {OFFICE_JOIN_ROLES,OFFICE_JOIN_PRIVACY,OFFICE_JOIN_INTRO,officeJoinFailure,validateOfficeJoin} from '../public/jamsilsari/js/officeJoinPage.mjs';
import {fillOfficeJoin,ROLES} from '../public/js/adminMemberOffices.mjs';
import {parseAdminDeepLink} from '../public/js/adminDeepLinks.mjs';

const sample = {office_name:' 합성 사무소 ',registration_no:'00000-2000-00000',applicant_name:'합성 신청인',role:'대표',phone:'(010) 0000-0000',message:' ',privacy_consent:true};
const load = path => readFile(new URL(`../${path}`,import.meta.url),'utf8');

test('accepts and normalizes only submitted fields with explicit, versioned consent',() => {
  assert.deepEqual(OFFICE_JOIN_ROLES,ROLES);
  assert.deepEqual(validateOfficeJoin({...sample,address:'ignore',registered_phone:'ignore',representative:'ignore'}),{
    errors:{},value:{p_office_name:'합성 사무소',p_registration_no:'00000-2000-00000',p_applicant_name:'합성 신청인',p_role:'대표',p_phone:'01000000000',p_message:null,p_privacy_version:OFFICE_JOIN_PRIVACY.version},
  });
  for (const phone of ['(02) 000-0000','01000000000','02-0000-0000']) assert.deepEqual(validateOfficeJoin({...sample,phone}).errors,{});
});

test('validates required fields, formats, control characters and length boundaries',() => {
  for (const [key,value] of Object.entries({office_name:'가'.repeat(81),registration_no:'12-3',applicant_name:'가\n가',role:'운영자',phone:'01000000000x',message:'가'.repeat(301),privacy_consent:'true'})) {
    assert.ok(validateOfficeJoin({...sample,[key]:value}).errors[key],key);
  }
  assert.deepEqual(validateOfficeJoin({...sample,message:'🌿'.repeat(300)}).errors,{});
  assert.ok(validateOfficeJoin({...sample,message:5}).errors.message);
  assert.equal(officeJoinFailure({code:'PGRST202'}),'unavailable');
  assert.equal(officeJoinFailure({code:'P0001'}),'failed');
  assert.equal(officeJoinFailure(new TypeError('network')),'unknown');
});

test('registration number accepts every certificate format and explains what is wrong',() => {
  const check = registration_no => validateOfficeJoin({...sample,registration_no});
  for (const [typed,saved] of [['00000200000000','00000-2000-00000'],['제 00000–2000–00000 호','00000-2000-00000'],['등록번호： 제 ０００００—２０００—０００００ 호','00000-2000-00000'],['123123123123','123123123123'],['가0000-0000','가0000-0000']]) {
    assert.deepEqual(check(typed).errors,{},typed);
    assert.equal(check(typed).value.p_registration_no,saved);
  }
  for (const typed of ['','1234','abcd-1234','가나다라마','0000--0000','0'.repeat(31)]) assert.ok(check(typed).errors.registration_no,typed);
  for (const [typed,reason] of [['',/적어 주세요/],['1234',/너무 짧아요/],['abcd-1234',/번호만 적어 주세요/],['0000--0000',/줄표/],['0'.repeat(31),/너무 길어요/]]) assert.match(check(typed).errors.registration_no,reason,typed);
});

test('the example stays visible while typing',async () => {
  const page = await load('public/jamsilsari/office-join.html');
  assert.match(page,/id="registration-help"[^>]*>[^\n]*예: 11710-2018-00000/);
  assert.doesNotMatch(page,/name="registration_no"[^>]*placeholder/);
});

test('applicant copy, safe public markup, consent version and admin verification stay in sync',async () => {
  const [join,seek,invite,admin,sql,index] = await Promise.all(['public/jamsilsari/office-join.html','public/jamsilsari/seek.html','public/jamsilsari/office-invite.html','public/js/adminMemberOffices.mjs','docs/platform/apply-078-office-join.sql','public/jamsilsari/index.html'].map(load));
  for (const kind of ['Content-Security-Policy','robots','referrer']) {
    const tag = new RegExp(`<meta [^>]+="${kind}"[^>]+>`);
    assert.equal(join.match(tag)[0],seek.match(tag)[0]);
  }
  assert.match(join,/<h1>우리 사무소도 함께하기<\/h1>/);
  assert.match(join,/서류는 지금 보내지 않으셔도 돼요/);
  assert.doesNotMatch(join,/name="(?:address|representative)"|type="file"/);
  assert.match(join,/대표가 아니시면 대표님께 먼저 말씀해 주세요\. 서울부동산정보광장에 나온 사무소 번호로 전화드려 대표님께 확인해요\.<\/p>\s*<button/);
  assert.match(invite,/로그인한 계정을 내 사무소에 연결해요/);
  assert.match(index,/office-join.html">우리 사무소도 함께하기/);
  assert.match(OFFICE_JOIN_INTRO,/신청서를 남겨 주세요/);
  assert.equal(OFFICE_JOIN_PRIVACY.purpose,'이용 신청 접수, 등록된 사무소인지와 신청할 수 있는 분인지 확인, 결과 안내');
  assert.equal(OFFICE_JOIN_PRIVACY.fields,'사무소 이름, 등록번호, 신청하는 분 이름과 역할, 연락받을 번호 (선택: 전할 말)');
  assert.equal(OFFICE_JOIN_PRIVACY.retention,'신청을 승인하거나 거절하거나 취소하실 때까지 보관하고, 그 뒤 바로 지워요.');
  assert.equal(OFFICE_JOIN_PRIVACY.choice,'동의하지 않으셔도 되지만, 그러면 신청을 받을 수 없어요. 전할 말은 적지 않아도 괜찮아요.');
  assert.ok(sql.includes(`'${OFFICE_JOIN_PRIVACY.version}'`));
  assert.ok(admin.includes('공공 기록(다르면 등록증)으로 사무소를 확인했습니다'));
  assert.ok(admin.includes('공공 기록에 나온 번호로 전화해 대표에게 확인했습니다'));
  assert.ok(admin.includes('신청서에 적힌 번호를 옮기지 마세요.'));
});

test('prefill writes only office name and number, never representative or verification evidence',() => {
  const allowed = {registration_no:{},office_name:{}};
  const untouched = {representative:Object.freeze({value:''}),address:Object.freeze({value:''}),registered_phone:Object.freeze({value:''}),documents_checked:Object.freeze({checked:false}),representative_checked:Object.freeze({checked:false})};
  fillOfficeJoin({elements:{...allowed,...untouched}},{...sample,representative:'합성',address:'합성',registered_phone:sample.phone,documents_checked:true,representative_checked:true});
  for (const [key,field] of Object.entries(allowed)) assert.equal(field.value,sample[key]);
  assert.equal(parseAdminDeepLink('#office-joins').section,'pf-offices');
  assert.equal(parseAdminDeepLink('#office-joins/contact'),null);
  assert.equal(parseAdminDeepLink('#office-joins-forget').section,'pf-offices');
  assert.equal(parseAdminDeepLink('#office-joins-forget/contact'),null);
});
