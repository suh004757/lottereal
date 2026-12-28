import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

import {
  SUCCESS_ACTION_LABELS,
  advertisingTermsValue,
  confirmationValues,
  inferAdvertisingChoice,
  inferConfirmationSource,
  localDateValue,
} from '../public/js/adminListingConfirmation.mjs';

test('의뢰자와 방문 답변을 기존 확인 등급·권한 값으로만 변환한다', () => {
  assert.deepEqual(confirmationValues({source:'owner',visited:'no'}), {
    tier:'owner_listed',authority:'소유자 본인 확인',delegationRequired:false,visitFields:false,visitNote:'',
  });
  assert.deepEqual(confirmationValues({source:'delegate',visited:'yes'}), {
    tier:'site_visit',authority:'대리인, 위임 확인',delegationRequired:true,visitFields:true,visitNote:'',
  });
  const tenantVisit = confirmationValues({source:'tenant',visited:'yes'});
  assert.equal(tenantVisit.tier,'tenant_listed');
  assert.equal(tenantVisit.authority,'거주 임차인 확인');
  assert.equal(tenantVisit.visitFields,false);
  assert.match(tenantVisit.visitNote,/방문 사실은 이 확인 등급에 함께 저장할 수 없습니다/);
  assert.equal(confirmationValues({source:'owner',visited:''}).tier,'');
});

test('광고 조건 선택은 기존 advertising_terms 문자열로 보존된다', () => {
  assert.equal(advertisingTermsValue('as_listed'),'적은 가격 그대로 광고');
  assert.equal(advertisingTermsValue('negotiable'),'가격 조정 가능');
  assert.equal(advertisingTermsValue('custom','  반려동물 협의  '),'반려동물 협의');
  assert.deepEqual(inferAdvertisingChoice('가격 조정 가능'),{choice:'negotiable',custom:''});
  assert.deepEqual(inferAdvertisingChoice('반려동물 협의'),{choice:'custom',custom:'반려동물 협의'});
});

test('기존 확인 기록을 질문 UI로 역변환하고 날짜는 로컬 날짜를 쓴다', () => {
  assert.equal(inferConfirmationSource({tier:'owner_listed',authority:'소유자 본인 확인'}),'owner');
  assert.equal(inferConfirmationSource({tier:'site_visit',authority:'대리인, 위임 확인'}),'delegate');
  assert.equal(inferConfirmationSource({tier:'tenant_listed'}),'tenant');
  assert.equal(localDateValue(new Date(2026,11,28,23,59)),'2026-12-28');
  assert.equal(localDateValue(new Date('invalid')),'');
});

test('완료 화면은 요구된 네 가지 행동을 순서대로 제공한다', () => {
  assert.deepEqual([...SUCCESS_ACTION_LABELS],['손님 화면 보기','다른 곳에도 올리기','하나 더 올리기','목록으로']);
  const source = readFileSync(new URL('../public/js/admin-dashboard.js',import.meta.url),'utf8');
  assert.match(source,/actions\.append\(view,portal,another,list\)/);
  assert.match(source,/portalPosting\.open\(listing\)/);
  assert.match(source,/values\.delegationRequired && !delegationCheck\?\.checked \? '' : values\.authority/);
  assert.match(source,/propertyForm\.classList\.add\('has-save-receipt'\)/);
});

test('확인 화면은 법적 확인을 미리 체크하지 않고 별도 위임 확인을 둔다', () => {
  const html = readFileSync(new URL('../public/admin/dashboard.html',import.meta.url),'utf8');
  for (const text of ['누가 맡겼나요?','집에 직접 가 봤나요?','어떻게 연락이 왔나요?','광고해도 되는 조건']) assert.match(html,new RegExp(text.replace('?','\\?')));
  assert.match(html,/name="delegation_confirmed"/);
  assert.match(html,/name="office_verified"/);
  assert.doesNotMatch(html,/name="(?:delegation_confirmed|office_verified)"[^>]*checked/);
  assert.match(html,/name="requested_on"/);
});
