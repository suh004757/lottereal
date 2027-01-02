import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
  ADMIN_DEEP_LINKS,
  adminDeepLink,
  consumeAdminDeepLink,
  parseAdminDeepLink,
  rememberAdminDeepLink
} from '../public/js/adminDeepLinks.mjs';

const id = '123e4567-e89b-42d3-a456-426614174000';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

test('coarse Kakao routes use fragments and map to authenticated admin sections', () => {
  assert.deepEqual(ADMIN_DEEP_LINKS, {
    listingRequests: '#listing-requests',
    siteInquiries: '#site-inquiries',
    memberWithdrawals: '#member-withdrawals'
  });
  assert.deepEqual(parseAdminDeepLink('#listing-requests'), {section:'pf-requests',kind:'listing-request',id:''});
  assert.deepEqual(parseAdminDeepLink('#site-inquiries'), {section:'inquiries',kind:'site-inquiry',id:''});
  assert.deepEqual(parseAdminDeepLink('#member-withdrawals'), {section:'member-withdrawals',kind:'member-withdrawal',id:''});
  assert.equal(adminDeepLink('listing-request'), '#listing-requests');
});

test('exact identifiers remain in validated fragments and unsafe targets are rejected', () => {
  for (const [kind, route] of [
    ['listing-request','listing-requests'],
    ['site-inquiry','site-inquiries'],
    ['member-withdrawal','member-withdrawals']
  ]) {
    assert.equal(adminDeepLink(kind,id), `#${route}/${id}`);
    assert.equal(parseAdminDeepLink(`#${route}/${id}`).id, id);
  }
  for (const unsafe of ['#listing-requests/not-an-id', '#site-inquiries/'+id+'?email=x', '#member-withdrawals/'+id+'/more', '#unknown/'+id]) {
    assert.equal(parseAdminDeepLink(unsafe), null);
  }
  assert.throws(() => adminDeepLink('site-inquiry','private@example.com'));
});

test('login return preserves only a validated deep-link fragment in session storage', () => {
  const session = storage();
  assert.equal(rememberAdminDeepLink(`#site-inquiries/${id}`, session), true);
  assert.equal(consumeAdminDeepLink(session), `#site-inquiries/${id}`);
  assert.equal(consumeAdminDeepLink(session), '#dashboard');
  assert.equal(rememberAdminDeepLink('#site-inquiries/private@example.com', session), false);
  assert.equal(rememberAdminDeepLink('#pf-requests', session), true);
  assert.equal(consumeAdminDeepLink(session), '#listing-requests');
});

test('dashboard gates detail reads and provides all three detail surfaces', () => {
  const dashboard = readFileSync(new URL('../public/js/admin-dashboard.js', import.meta.url), 'utf8');
  const platform = readFileSync(new URL('../public/js/adminPlatform.js', import.meta.url), 'utf8');
  const inquiries = readFileSync(new URL('../public/js/adminInquiryBoard.mjs', import.meta.url), 'utf8');
  const login = readFileSync(new URL('../public/js/admin-login.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../public/admin/dashboard.html', import.meta.url), 'utf8');
  const withdrawalRead = dashboard.indexOf('loadMemberWithdrawals(deepLink.id)');
  assert.ok(withdrawalRead > dashboard.indexOf("currentAdmin.app_metadata?.role !== 'admin'"));
  assert.match(dashboard,/loadMemberWithdrawals\(targetWithdrawalId\)/);
  assert.match(dashboard,/rememberAdminDeepLink\(\)/);
  assert.match(login,/consumeAdminDeepLink\(\)/);
  assert.match(platform,/selectRequest\(id\)/);
  assert.ok(dashboard.indexOf("currentAdmin.app_metadata?.role !== 'admin'") < dashboard.indexOf('inquiryBoard = mountAdminCustomers('));
  assert.match(inquiries,/\.from\('inquiries'\).*\.eq\('id',id\)/s);
  assert.match(dashboard,/\.from\('pf_members'\).*\.not\('deletion_requested_at', 'is', null\)/s);
  assert.match(html,/id="member-withdrawals-section"/);
  assert.doesNotMatch(dashboard,/pf_process_member_deletion/);
});

test('privacy copy separates site alerts from unchanged Zigbang handling and aligns listing consent', () => {
  const ko = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
  const en = readFileSync(new URL('../public/EN.html', import.meta.url), 'utf8');
  const request = readFileSync(new URL('../public/jamsilsari/js/requestPage.mjs', import.meta.url), 'utf8');
  assert.match(ko,/사장님이 지정한 관리자에게 카카오톡으로 알립니다/);
  assert.match(ko,/회원 탈퇴는 요청 종류·건수·링크만 전송/);
  assert.match(ko,/이 안내 공개 전에 접수된 건은 건수만/);
  assert.match(ko,/카카오 서비스 정책 및 해당 계정의 채팅 보관·삭제 기능/);
  assert.match(ko,/직방에서 전달된 문의 이메일은 상담 확인 목적으로만 처리합니다/);
  assert.match(en,/separate site-operations alerts/);
  assert.match(en,/Withdrawal notices contain only the event type, count, and admin link/);
  assert.match(request,/이름·연락처·상세주소·전할 내용 원문은 보내지 않습니다/);
  assert.match(request,/거래 조건과 광고 권한을 확인해 달라고 요청합니다/);
  assert.match(ko,/개인정보 수집·이용 및 중개 의뢰·광고 동의 기록/);
});
