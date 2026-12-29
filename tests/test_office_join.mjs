import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {OFFICE_JOIN_ROLES,OFFICE_JOIN_PRIVACY,OFFICE_JOIN_INTRO,officeJoinFailure,validateOfficeJoin} from '../public/jamsilsari/js/officeJoinPage.mjs';
import {fillOfficeJoin,ROLES} from '../public/js/adminMemberOffices.mjs';
import {parseAdminDeepLink} from '../public/js/adminDeepLinks.mjs';

const sample = {office_name:' 합성 사무소 ',registration_no:'00000-2000-00000',representative:'합성 대표',applicant_name:'합성 신청인',role:'대표',phone:'(010) 0000-0000',message:' ',privacy_consent:true};
const load = path => readFile(new URL(`../${path}`,import.meta.url),'utf8');

test('accepts and normalizes only submitted fields with explicit, versioned consent',() => {
  assert.deepEqual(OFFICE_JOIN_ROLES,ROLES);
  assert.deepEqual(validateOfficeJoin({...sample,address:'ignore',registered_phone:'ignore'}),{
    errors:{},value:{p_office_name:'합성 사무소',p_registration_no:'00000-2000-00000',p_representative:'합성 대표',p_applicant_name:'합성 신청인',p_role:'대표',p_phone:'01000000000',p_message:null,p_privacy_version:OFFICE_JOIN_PRIVACY.version},
  });
  for (const phone of ['(02) 000-0000','01000000000','02-0000-0000']) assert.deepEqual(validateOfficeJoin({...sample,phone}).errors,{});
});

test('validates required fields, formats, control characters and length boundaries',() => {
  for (const [key,value] of Object.entries({office_name:'가'.repeat(81),registration_no:'123-4-5',representative:'가\n가',applicant_name:'',role:'운영자',phone:'01000000000x',message:'가'.repeat(301),privacy_consent:'true'})) {
    assert.ok(validateOfficeJoin({...sample,[key]:value}).errors[key],key);
  }
  assert.deepEqual(validateOfficeJoin({...sample,message:'🌿'.repeat(300)}).errors,{});
  assert.ok(validateOfficeJoin({...sample,message:5}).errors.message);
  assert.equal(officeJoinFailure({code:'PGRST202'}),'unavailable');
  assert.equal(officeJoinFailure({code:'P0001'}),'failed');
  assert.equal(officeJoinFailure(new TypeError('network')),'unknown');
});

test('applicant copy, safe public markup, consent version and admin verification stay in sync',async () => {
  const [join,seek,invite,admin,sql,index] = await Promise.all(['public/jamsilsari/office-join.html','public/jamsilsari/seek.html','public/jamsilsari/office-invite.html','public/js/adminMemberOffices.mjs','docs/platform/apply-078-office-join.sql','public/jamsilsari/index.html'].map(load));
  for (const kind of ['Content-Security-Policy','robots','referrer']) {
    const tag = new RegExp(`<meta [^>]+="${kind}"[^>]+>`);
    assert.equal(join.match(tag)[0],seek.match(tag)[0]);
  }
  assert.match(join,/<h1>우리 사무소도 함께하기<\/h1>/);
  assert.match(join,/서류는 지금 보내지 않으셔도 돼요/);
  assert.doesNotMatch(join,/name="address"|type="file"/);
  assert.match(invite,/로그인한 계정을 내 사무소에 연결해요/);
  assert.match(index,/office-join.html">우리 사무소도 함께하기/);
  assert.match(OFFICE_JOIN_INTRO,/신청서를 남겨 주세요/);
  assert.match(OFFICE_JOIN_PRIVACY.notice,/처리가 끝나면 관리자가 지워요/);
  assert.ok(sql.includes(`'${OFFICE_JOIN_PRIVACY.version}'`));
  assert.ok(admin.includes('공공 기록(다르면 등록증)으로 사무소를 확인했습니다'));
  assert.ok(admin.includes('공공 기록에 나온 번호로 전화해 대표에게 확인했습니다'));
  assert.ok(admin.includes('신청서에 적힌 번호를 옮기지 마세요.'));
});

test('prefill writes exactly three fields, never verification evidence or contact data',() => {
  const allowed = {registration_no:{},office_name:{},representative:{}};
  const untouched = {address:Object.freeze({value:''}),registered_phone:Object.freeze({value:''}),documents_checked:Object.freeze({checked:false}),representative_checked:Object.freeze({checked:false})};
  fillOfficeJoin({elements:{...allowed,...untouched}},{...sample,address:'합성',registered_phone:sample.phone,documents_checked:true,representative_checked:true});
  for (const [key,field] of Object.entries(allowed)) assert.equal(field.value,sample[key]);
  assert.equal(parseAdminDeepLink('#office-joins').section,'pf-offices');
  assert.equal(parseAdminDeepLink('#office-joins/contact'),null);
});
