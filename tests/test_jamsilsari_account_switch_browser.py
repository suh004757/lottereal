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

    def open(self, width, office):
        self.auth_calls = []
        context = self.browser.new_context(viewport={'width': width, 'height': 900})
        self.addCleanup(context.close)
        user = {'id': USER, 'aud': 'authenticated', 'email': 'person@example.com', 'app_metadata': {'provider': 'kakao'}}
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
        if os.environ.get('JAMSILSARI_LOGIN_CAPTURE_DIR'):
            page.screenshot(path=Path(os.environ['JAMSILSARI_LOGIN_CAPTURE_DIR']) / f'{name}.png')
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
                page.get_by_text('아직 게시한 매물이 없습니다.').wait_for()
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

    def test_visitor_has_no_office_shortcut_and_can_pick_another_account(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'office.html')
        page.get_by_text('아직 사무소와 연결되지 않았어요').wait_for()
        page.get_by_role('button', name='다른 계정으로 로그인').click()
        page.wait_for_url('**/login.html?return=*switch=1')
        form = page.get_by_role('form', name='로그인')
        form.wait_for()
        self.assertIsNone(page.evaluate('localStorage.getItem("jamsilsari-member-session")'))
        self.assertIn('switch=1', page.locator('[data-login-kind=visitor]').get_attribute('href'))
        form.get_by_role('button', name='카카오로 로그인').click()
        page.get_by_text('로그인을 취소했습니다').wait_for()
        form.wait_for()
        self.assertEqual(self.auth_calls[0]['prompt'], ['select_account'])
        self.assertEqual(page.locator('.view-switch').count(), 0)

    def test_me_page_hides_office_shortcut_from_visitors(self):
        page = self.open(390, office=False)
        page.goto(self.root + 'me.html')
        page.get_by_role('button', name='다른 계정으로 로그인').wait_for()
        page.wait_for_load_state('networkidle')
        self.assertEqual(page.get_by_role('link', name='중개사무소 화면으로 가기').count(), 0)
        self.assertEqual(page.locator('.view-switch').count(), 0)


if __name__ == '__main__':
    unittest.main()
