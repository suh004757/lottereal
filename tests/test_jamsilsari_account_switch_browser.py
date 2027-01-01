"""One person can be a visitor and an office member; local browser only, no Auth server is contacted."""
import json
import os
import time
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, QuietHandler, sync_playwright

USER = '11111111-1111-4111-8111-111111111111'

LISTING = {'id': '00000000-0000-4000-8000-000000000153', 'title': '합성 매물', 'site': 'jamsilsari'}
REQUEST = {'kind': 'owner', 'transaction_type': '전세', 'places': ['잠실동'], 'amount': 50000, 'monthly': None, 'status': 'published',
           'ended_by_self': False, 'link_id': '00000000-0000-4000-8000-000000000001', 'listings': [LISTING], 'history': [{'status': 'new', 'date': '2026-12-20'}]}
SEEK = {'kind': 'seek', 'transaction_type': '월세', 'places': ['삼전동', '석촌동'], 'amount': 5000, 'monthly': 60, 'status': 'searching',
        'ended_by_self': False, 'listings': [], 'history': [{'status': 'new', 'date': '2026-12-22'}]}


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class AccountSwitchBrowserTest(unittest.TestCase):
    def setUp(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=PUBLIC))
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.origin = f'http://127.0.0.1:{server.server_port}'
        self.root = self.origin + '/jamsilsari/'
        playwright = sync_playwright().start()
        self.addCleanup(playwright.stop)
        self.browser = playwright.chromium.launch(executable_path=CHROME, headless=True, args=['--no-sandbox'])
        self.addCleanup(self.browser.close)

    def open(self, width, office, admin=False):
        self.auth_calls = []
        self.saved = []
        context = self.browser.new_context(viewport={'width': width, 'height': 900})
        self.addCleanup(context.close)
        user = {'id': USER, 'aud': 'authenticated', 'email': 'person@example.com', 'app_metadata': {'provider': 'kakao', **({'role': 'admin'} if admin else {})}}
        session = {'access_token': 'a.b.c', 'refresh_token': 'r', 'token_type': 'bearer', 'expires_in': 3600,
                   'expires_at': int(time.time()) + 3600, 'user': user}

        def handle(route):
            url = urlsplit(route.request.url)
            cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
            if route.request.url.startswith(self.origin + '/'):
                route.continue_()
            elif url.path == '/auth/v1/authorize':
                self.auth_calls.append(parse_qs(url.query))
                route.fulfill(status=302, headers={'location': self.root + 'login.html?error=access_denied'})
            elif route.request.method == 'OPTIONS' or url.path.endswith('/logout'):
                route.fulfill(status=204, headers=cors)
            elif url.path.endswith('/pf_members'):
                route.fulfill(json=[{'user_id': USER, 'deletion_requested_at': None}], headers=cors)
            elif url.path.endswith('/member_list_my_listings') and not office:
                route.fulfill(status=403, json={'code': '42501', 'message': 'denied'}, headers=cors)
            elif url.path.endswith('/pf_request_status_enabled') or url.path.endswith('/pf_seek_enabled'):
                route.fulfill(json=True, headers=cors)
            elif url.path.endswith('/pf_submit_listing_request_with_status'):
                route.fulfill(json={'token': 'a' * 64}, headers=cors)
            elif url.path.endswith('/pf_request_status_read'):
                route.fulfill(json=REQUEST, headers=cors)
            elif url.path.endswith('/auth/v1/user'):
                route.fulfill(json=user, headers=cors)
            elif url.path.endswith('/claim_office_invite'):
                self.saved.append((route.request.post_data_json, ''))
                route.fulfill(json='00000000-0000-4000-8000-000000000009', headers=cors)
            elif url.path.endswith('/member_save_request'):
                self.saved.append((route.request.post_data_json, route.request.headers['authorization']))
                route.fulfill(json=True, headers=cors)
            elif url.path.endswith('/member_forget_request'):
                self.saved.append((route.request.post_data_json, ''))
                route.fulfill(json=True, headers=cors)
            elif url.path.endswith('/member_my_requests'):
                route.fulfill(json=[REQUEST, SEEK] if self.saved else [], headers=cors)
            elif url.path.endswith('/auth/v1/settings'):
                route.fulfill(json={'external': {'google': True}}, headers=cors)
            elif '/rest/v1/' in url.path:
                route.fulfill(json=[], headers=cors)
            else:
                route.abort()

        context.route('**/*', handle)
        page = context.new_page()
        self.errors = []
        page.on('pageerror', lambda error: self.errors.append(str(error)))
        page.goto(self.root + 'terms.html')
        page.evaluate('s => localStorage.setItem("jamsilsari-member-session", s)', json.dumps(session))
        return page

    def capture(self, page, name):
        if folder := os.environ.get('JAMSILSARI_LOGIN_CAPTURE_DIR') or os.environ.get('OFFICE_CAPTURES'):
            page.screenshot(path=Path(folder) / f'{name}.png')
        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)

    def test_office_member_moves_between_both_screens_without_signing_in_again(self):
        for width in (360, 1280):
            with self.subTest(width=width):
                page = self.open(width, office=True)
                page.goto(self.root + 'request.html')
                self.assertEqual(page.locator('[data-auth-link]').inner_text(), '내 계정')
                page.locator('[data-auth-link]').click()
                page.get_by_role('link', name='중개사무소 화면으로 가기').wait_for()
                self.assertIn('카카오로 로그인했어요', page.locator('#account').inner_text())
                self.capture(page, f'me-{width}')
                page.get_by_role('link', name='중개사무소 화면으로 가기').click()
                page.get_by_text('아직 올린 매물이 없어요.').wait_for()
                self.capture(page, f'office-{width}')
                switch = page.get_by_role('navigation', name='화면 바꾸기')
                switch.get_by_role('link', name='손님 화면').click()
                page.wait_for_url('**/index.html')
                page.goto(self.root + 'request.html')
                self.capture(page, f'request-{width}')
                switch.get_by_role('link', name='중개사무소 화면').click()
                page.wait_for_url('**/office.html')
                self.assertEqual(self.auth_calls, [])
                self.assertEqual(self.errors, [])

    def test_staff_reach_every_screen_from_one_login(self):
        for width in (360, 1280):
            with self.subTest(width=width):
                page = self.open(width, office=False, admin=True)
                page.goto(self.root + 'me.html')
                page.get_by_text('롯데부동산 관리자 계정이에요.').wait_for()
                switch = page.get_by_role('navigation', name='화면 바꾸기')
                self.assertEqual(switch.get_by_role('link').all_inner_texts(), ['손님 화면', '사무소 화면', '관리자 화면'])
                self.capture(page, f'staff-me-{width}')
                switch.get_by_role('link', name='사무소 화면').click()
                page.get_by_role('link', name='매물 올리기').wait_for()
                self.assertEqual(switch.locator('[aria-current]').inner_text(), '사무소 화면')
                self.assertEqual(page.locator('.office-staff a').evaluate_all('links => links.map(a => a.getAttribute("href"))'), [
                    '../admin/login.html?from=jamsilsari#new-listing', '../admin/login.html?from=jamsilsari#listings',
                    '../admin/login.html?from=jamsilsari#site-inquiries'])
                self.assertEqual(page.get_by_text('아직 사무소와 연결되지').count(), 0)
                self.capture(page, f'staff-office-{width}')
                # Google is asked once, and not again when the person comes back without choosing an account.
                page.get_by_role('link', name='매물 올리기').click()
                page.wait_for_url('**/jamsilsari/login.html*')
                self.assertEqual([call['provider'] for call in self.auth_calls], [['google']])
                page.goto(self.origin + '/admin/login.html')
                page.get_by_role('button', name='Google 계정으로 계속').wait_for()
                self.assertEqual(page.evaluate('sessionStorage.getItem("lr_admin_return_hash")'), '#new-listing')
                self.assertEqual(len(self.auth_calls), 1)
                self.assertEqual(self.errors, [])

    def test_visitor_has_no_office_shortcut_and_can_pick_another_account(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'office.html')
        page.get_by_text('아직 사무소와 연결되지 않았어요').wait_for()
        self.assertTrue(page.evaluate('''async id => (await import("/js/buildingTransfer.mjs"))
            .saveBuildingTransfer("customer", {address:"서울 송파구 잠실동 1"}, id)''', USER))
        page.get_by_role('button', name='다른 계정으로 로그인').click()
        page.wait_for_url('**/login.html?return=*switch=1')
        self.assertIsNone(page.evaluate('sessionStorage.getItem("building-register-handoff:customer")'))
        form = page.get_by_role('form', name='로그인')
        form.wait_for()
        self.assertIsNone(page.evaluate('localStorage.getItem("jamsilsari-member-session")'))
        self.assertIn('switch=1', page.locator('[data-login-kind=visitor]').get_attribute('href'))
        form.get_by_role('button', name='카카오로 로그인').click()
        page.get_by_text('로그인을 취소했습니다').wait_for()
        form.wait_for()
        self.assertEqual(self.auth_calls[0]['prompt'], ['select_account'])
        self.assertEqual(page.locator('.view-switch').count(), 0)

    def test_office_invite_needs_one_confirmation(self):
        for width in (360, 1280):
            with self.subTest(width=width):
                page = self.open(width, office=False)
                page.goto(self.root + 'office-invite.html#' + 'a' * 48)
                accept = page.get_by_role('button', name='이 계정으로 수락')
                accept.wait_for()
                self.assertTrue(accept.is_disabled())
                self.capture(page, f'invite-{width}')
                page.get_by_role('checkbox').check()
                accept.click()
                page.get_by_text('사무소에 연결되었습니다.').wait_for()
                self.assertEqual(self.saved, [({'token': 'a' * 48, 'declaration': '2026-12-28'}, '')])

    def test_me_page_hides_office_shortcut_from_visitors(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'me.html')
        page.get_by_role('button', name='다른 계정으로 로그인').wait_for()
        page.wait_for_load_state('networkidle')
        self.assertEqual(page.get_by_role('link', name='중개사무소 화면으로 가기').count(), 0)
        self.assertEqual(page.locator('.view-switch').count(), 0)

    def test_signed_in_request_shows_up_in_the_account(self):
        for width in (360, 1280):
            with self.subTest(width=width):
                page = self.open(width, office=False)
                page.goto(self.root + 'me.html')
                page.get_by_text('로그인한 채로 집을 내놓거나').wait_for()
                page.goto(self.root + 'request.html')
                page.get_by_text('이 접수가 내 계정에 연결돼요').wait_for()
                page.locator('[name=transaction_type]').select_option('전세')
                page.locator('[name=property_type]').select_option('아파트')
                for name, value in (('district', '잠실동'), ('address_text', '시험시 합성동 0'), ('deposit_manwon', '50000'),
                                    ('owner_name', '합성'), ('owner_phone', '01000000000')):
                    page.locator(f'[name={name}]').fill(value)
                page.locator('[name=owner_role]').select_option('소유자')
                for name in ('privacy_consent', 'brokerage_consent'):
                    page.locator(f'[name={name}]').check()
                page.get_by_role('button', name='등록 요청 보내기').click()
                page.get_by_role('link', name='내 계정에서 보기').click()
                page.locator('.my-request').nth(1).wait_for()
                self.assertEqual(self.saved, [({'p_token': 'a' * 64}, 'Bearer a.b.c')])
                text = page.locator('#my-requests').inner_text()
                for expected in ('잠실동 전세', '희망 금액 5억', '매물을 올렸어요', '합성 매물', '삼전동, 석촌동 월세', '매물을 찾고 있어요'):
                    self.assertIn(expected, text)
                self.assertEqual(page.locator('.page-intro h1').inner_text(), '내 계정')
                self.capture(page, f'requests-{width}')
                page.once('dialog', lambda dialog: dialog.accept())
                page.locator('.my-request').first.get_by_role('button', name='내 계정에서 빼기').click()
                page.locator('.my-request').nth(1).wait_for(state='detached')
                self.assertEqual(self.saved[-1][0], {'p_link': REQUEST['link_id']})
                self.assertEqual(self.errors, [])

    def test_change_in_another_tab_clears_the_account_and_blocks_a_late_save(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'request.html')
        page.get_by_text('이 접수가 내 계정에 연결돼요').wait_for()
        me = page.context.new_page()
        me.goto(self.root + 'me.html')
        me.get_by_text('person@example.com').wait_for()
        page.evaluate('''() => {const s = JSON.parse(localStorage.getItem("jamsilsari-member-session"));
            s.user.id = "22222222-2222-4222-8222-222222222222";s.user.email = "other@example.com";
            localStorage.setItem("jamsilsari-member-session", JSON.stringify(s));}''')
        me.get_by_text('other@example.com').wait_for()
        self.assertEqual(me.get_by_text('person@example.com').count(), 0)
        saved = page.evaluate('''async () => (await import("/jamsilsari/js/memberRequests.mjs"))
            .saveToAccount("a".repeat(64), "11111111-1111-4111-8111-111111111111")''')
        self.assertFalse(saved)
        self.assertEqual(self.saved, [])

    def test_saved_link_can_be_added_from_the_status_page(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'status.html#' + 'a' * 64)
        page.get_by_role('button', name='내 계정에 저장').click()
        page.get_by_text('내 계정에 저장했어요.').wait_for()
        self.assertEqual(len(self.saved), 1)
        page.evaluate('localStorage.clear()')
        page.reload()
        page.get_by_text('합성 매물').wait_for()
        self.assertFalse(page.locator('#save-account').is_visible())


if __name__ == '__main__':
    unittest.main()
