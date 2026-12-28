"""Local browser coverage for consent and OAuth handoff; does not contact an Auth server."""
import os
import re
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, unquote, urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, QuietHandler, sync_playwright


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class KakaoLoginBrowserTest(unittest.TestCase):
    def test_switch_at_both_widths_and_oauth_handoff(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=PUBLIC))
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin = f'http://127.0.0.1:{server.server_port}'
        login = f'{origin}/jamsilsari/login.html'
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=CHROME, headless=True, args=['--no-sandbox'])
            try:
                for enabled in (False, True):
                    for width in (390, 1280):
                        with self.subTest(enabled=enabled, width=width):
                            self.exercise(browser, login, origin, enabled, width)
            finally:
                browser.close()

    def exercise(self, browser, login, origin, enabled, width):
        auth_calls = []
        in_app = enabled and width == 390
        context = browser.new_context(viewport={'width': width, 'height': 900},
                                      user_agent='Mobile KAKAOTALK' if in_app else None)
        try:
            def route_request(route):
                url = urlsplit(route.request.url)
                if route.request.url.startswith(origin + '/'):
                    if url.path.endswith('/js/config.mjs'):
                        response = route.fetch()
                        source = re.sub(r'ENABLE_KAKAO_SIGN_IN = \w+;', f'ENABLE_KAKAO_SIGN_IN = {str(enabled).lower()};', response.text())
                        route.fulfill(response=response, body=source)
                    else:
                        route.continue_()
                elif url.path == '/auth/v1/authorize':
                    auth_calls.append(parse_qs(url.query))
                    route.fulfill(status=302, headers={'location': login + '?error=access_denied'})
                else:
                    route.abort()

            context.route('**/*', route_request)
            page = context.new_page()
            page.goto(login)
            sign_in = page.get_by_role('form', name='로그인')
            sign_in.wait_for()
            self.assertEqual(sign_in.get_by_role('button').all_text_contents(),
                             ['카카오로 로그인', '구글로 로그인'] if enabled else ['구글로 로그인'])
            self.assertEqual(sign_in.get_by_role('checkbox').count(), 0)
            directory = os.environ.get('JAMSILSARI_LOGIN_CAPTURE_DIR')
            if directory:
                page.screenshot(path=Path(directory) / f'member-{width}-{"on" if enabled else "off"}.png')
            # A member signs in with one press and no consent is assumed for anyone else.
            sign_in.get_by_role('button').first.click()
            page.wait_for_url('**/login.html?return=*')
            sign_in.wait_for()
            self.assertEqual([call['provider'] for call in auth_calls], [['kakao' if enabled else 'google']])
            self.assertEqual(page.evaluate("sessionStorage.getItem('jamsilsari.consent')"), None)
            auth_calls.clear()

            page.get_by_text('처음이세요? 가입하기').click()
            google = page.get_by_role('button', name='구글로 계속하기')
            google.wait_for()
            form = page.locator('#login-controls .login-join form')
            kakao = page.get_by_role('button', name='카카오로 계속하기')
            self.assertEqual(kakao.count(), int(enabled))
            labels = form.locator('button').all_text_contents()
            self.assertEqual(labels, ['카카오로 계속하기', '구글로 계속하기'] if enabled else ['구글로 계속하기'])
            self.assertEqual(form.get_by_role('checkbox').count(), 3)
            self.assertEqual(page.get_by_text('외부 브라우저로 연 뒤', exact=False).count(), int(in_app))
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth === innerWidth'))
            if enabled:
                self.assertEqual(kakao.evaluate('(button) => getComputedStyle(button).backgroundColor'), 'rgb(254, 229, 0)')
                self.assertTrue(kakao.evaluate("(button) => getComputedStyle(button, '::before').backgroundImage.includes('kakao-login-symbol.svg')"))
                self.assertIn('카카오 또는 구글', form.inner_text())
            else:
                self.assertIn('구글 계정 식별값과 이메일', form.inner_text())

            directory = os.environ.get('JAMSILSARI_LOGIN_CAPTURE_DIR')
            if directory:
                # Viewport capture, with the real contact footer excluded.
                path = Path(directory) / f'login-{width}-kakao-{"on" if enabled else "off"}.png'
                page.locator('footer').evaluate("el => { el.style.visibility = 'hidden' }")
                page.screenshot(path=path)
                path.chmod(0o600)

            button = kakao if enabled else google
            button.click()
            self.assertFalse(auth_calls)
            for control in form.get_by_role('checkbox').all():
                control.check()
            button.click()
            page.wait_for_url('**/login.html?return=*')
            if enabled:
                page.get_by_text('로그인을 취소했습니다.', exact=False).wait_for()
                self.assertEqual(page.evaluate("sessionStorage.getItem('jamsilsari.consent')"), None)
            self.assertEqual(len(auth_calls), 1)
            self.assertEqual(auth_calls[0]['provider'], ['kakao' if enabled else 'google'])
            self.assertEqual(auth_calls[0].get('scope'), ['account_email'] if enabled else None)
            self.assertEqual(auth_calls[0]['code_challenge_method'], ['s256'])
            self.assertEqual(unquote(auth_calls[0]['redirect_to'][0]), login + '?return=/jamsilsari/me.html')
            if enabled:
                page.get_by_text('처음이세요? 가입하기').click()
                for control in form.get_by_role('checkbox').all():
                    control.check()
                with page.expect_request(lambda req: urlsplit(req.url).path == '/auth/v1/authorize'):
                    google.click()
                page.get_by_text('로그인을 취소했습니다.', exact=False).wait_for()
                self.assertEqual(len(auth_calls), 2)
                self.assertEqual(auth_calls[1]['provider'], ['google'])
                self.assertNotIn('scope', auth_calls[1])
        finally:
            context.close()
