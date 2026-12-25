from __future__ import annotations

import os
import re
import secrets
import shutil
import tempfile
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
CHROME = os.environ.get("LOTTEREAL_E2E_CHROME", "/opt/data/cache/ms-playwright/chromium-1248/chrome-linux64/chrome")
CAPTURES = Path(os.environ.get("LOTTEREAL_ALERT_CAPTURES", "/opt/data/cache/scratch/lr-kakao-connect-captures"))


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), "Chromium and Playwright are required")
class AlertConnectBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(PUBLIC)))
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.home = Path(tempfile.mkdtemp(prefix="alert-connect-browser-"))
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            executable_path=CHROME,
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
            env={**os.environ, "HOME": str(cls.home), "XDG_CONFIG_HOME": str(cls.home / "config")},
        )
        CAPTURES.mkdir(parents=True, exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.home, ignore_errors=True)

    def test_public_ready_cancel_invalid_and_pending_are_offline(self):
        context = self.browser.new_context(viewport={"width": 390, "height": 844})
        page = context.new_page()
        invite = secrets.token_hex(32)
        url = f"{self.base}/admin/alert-connect.html"
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(self.base) else route.abort())
        live = (PUBLIC / 'js' / 'alertConfig.mjs').read_text(encoding='utf-8')
        blank = re.sub(r"KAKAO_REST_API_KEY: '[^']*'", "KAKAO_REST_API_KEY: ''", live)
        page.route('**/js/alertConfig.mjs', lambda route: route.fulfill(content_type='text/javascript', body=blank))
        page.goto(f"{url}#invite={invite}", wait_until="networkidle")
        self.assertTrue(page.get_by_role("heading", name="아직 준비 중입니다").is_visible())
        self.assertFalse(page.get_by_role("button", name="카카오톡으로 알림 받기").is_visible())
        config = blank.replace("KAKAO_REST_API_KEY: ''", "KAKAO_REST_API_KEY: 'offline-app'")
        page.unroute('**/js/alertConfig.mjs')
        page.route('**/js/alertConfig.mjs', lambda route: route.fulfill(content_type='text/javascript', body=config))
        page.goto(f"{url}?fixture=ready#invite={invite}", wait_until="networkidle")
        self.assertTrue(page.get_by_role("heading", name="카카오톡 알림을 연결합니다").is_visible())
        self.assertNotIn(invite, page.url)
        page.screenshot(path=str(CAPTURES / "alert-connect-390.png"), full_page=True)
        page.set_viewport_size({"width": 1280, "height": 900})
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 1280)
        page.screenshot(path=str(CAPTURES / "alert-connect-1280.png"), full_page=True)
        page.set_viewport_size({"width": 360, "height": 800})
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 360)
        start = page.get_by_role("button", name="카카오톡으로 알림 받기")
        self.assertGreaterEqual(start.bounding_box()["height"], 44)

        def cancel_at_kakao(route):
            from urllib.parse import parse_qs, urlsplit
            query = parse_qs(urlsplit(route.request.url).query)
            self.assertEqual(query['redirect_uri'], ['https://lottes.co.kr/admin/alert-connect.html'])
            self.assertEqual(query['scope'], ['talk_message'])
            self.assertRegex(query['state'][0], r'^[a-f0-9]{48}$')
            route.fulfill(status=302, headers={'location': f"{url}?error=access_denied&state={query['state'][0]}"})

        page.route('https://kauth.kakao.com/oauth/authorize?*', cancel_at_kakao)
        start.click()
        page.get_by_role("heading", name="연결하지 않았습니다").wait_for()
        self.assertTrue(page.get_by_role("heading", name="연결하지 않았습니다").is_visible())
        self.assertNotIn("error=", page.url)

        page.goto(f"{self.base}/admin/alert-connect.html?case=invalid#invite=bad", wait_until="networkidle")
        self.assertTrue(page.get_by_role("heading", name="이 링크를 사용할 수 없습니다").is_visible())

        state = secrets.token_hex(24)
        invite = secrets.token_hex(32)
        page.goto(f"{self.base}/admin/alert-connect.html", wait_until="networkidle")
        page.evaluate("([key, value]) => sessionStorage.setItem(key, JSON.stringify({invite: value}))", [f"lr-alert-connect:{state}", invite])
        captured = []

        def fulfill_rpc(route):
            captured.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json", body="true")

        page.route("https://itcztvceelfvppjwhmvl.supabase.co/rest/v1/rpc/alert_submit", fulfill_rpc)
        page.goto(f"{self.base}/admin/alert-connect.html?code=offline-code&state={state}", wait_until="networkidle")
        self.assertTrue(page.get_by_role("heading", name="연결하고 있습니다").is_visible())
        self.assertEqual(captured, [{"p_invite": invite, "p_code": "offline-code"}])
        self.assertNotIn("offline-code", page.url)
        self.assertIsNone(page.evaluate("key => sessionStorage.getItem(key)", f"lr-alert-connect:{state}"))
        page.unroute('**/rest/v1/rpc/alert_submit')
        page.route('**/rest/v1/rpc/alert_submit', lambda route: route.fulfill(content_type='application/json', body='false'))
        page.evaluate("([key, value]) => sessionStorage.setItem(key, JSON.stringify({invite: value}))", [f"lr-alert-connect:{state}", invite])
        page.goto(f"{url}?code=offline-refused&state={state}", wait_until="networkidle")
        self.assertTrue(page.get_by_role("heading", name="이 링크를 사용할 수 없습니다").is_visible())
        context.close()

    def test_admin_unicode_invite_reconnect_stop_and_responsive_capture(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        page.route("https://fonts.googleapis.com/**", lambda route: route.abort())
        page.route("https://fonts.gstatic.com/**", lambda route: route.abort())
        page.goto(f"{self.base}/admin/login.html", wait_until="domcontentloaded")
        html = (PUBLIC / "admin" / "alert-recipients.html").read_text(encoding="utf-8")
        html = html.replace('<script type="module" src="../js/admin-alert-recipients.js"></script>', "")
        page.set_content(html)

        invites = [secrets.token_hex(32), secrets.token_hex(32)]
        page.evaluate(
            """async ({invites}) => {
              const rows = [{label:'owner', name:'김하늘 管理者', status:'active', connected_at:'2026-12-24T00:00:00Z'}];
              const calls = [];
              const api = {
                list: async () => rows,
                invite: async (name, label) => { calls.push(['invite', name, label]); return invites.shift(); },
                stop: async label => { calls.push(['stop', label]); rows[0].status = 'disconnected'; return true; }
              };
              const [{mountAlertRecipients}, {mountAdminNav}] = await Promise.all([
                import('/js/adminAlertRecipients.mjs'), import('/js/adminNav.mjs')
              ]);
              window.alertCalls = calls;
              mountAdminNav(document.querySelector('[data-admin-navigation]'), {onLogout: async () => {}});
              mountAlertRecipients(document, api);
            }""",
            {"invites": invites},
        )
        page.get_by_text("김하늘 管理者").wait_for()
        self.assertTrue(page.get_by_text("받는 중").is_visible())
        page.get_by_label("받는 사람 이름").fill("홍길동 알림")
        page.get_by_role("button", name="연결 링크 만들기").click()
        invite_url = page.get_by_label("초대 링크").input_value()
        self.assertRegex(invite_url, r"^https://lottes\.co\.kr/admin/alert-connect\.html#invite=[0-9a-f]{64}$")
        page.get_by_role("button", name="다시 연결").click()
        self.assertEqual(page.evaluate("window.alertCalls.slice(0, 2)"), [["invite", "홍길동 알림", None], ["invite", "김하늘 管理者", "owner"]])
        page.get_by_role("button", name="그만 받기").click()
        self.assertIn(["stop", "owner"], page.evaluate("window.alertCalls"))
        self.assertTrue(page.get_by_text("끊김").is_visible())
        page.evaluate("""() => {
          document.querySelector('[data-invite-url]').value = '';
          document.querySelector('[data-invite-reveal]').hidden = true;
        }""")
        page.screenshot(path=str(CAPTURES / "alert-recipients-1280.png"), full_page=True)
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 1280)

        page.set_viewport_size({"width": 390, "height": 844})
        page.screenshot(path=str(CAPTURES / "alert-recipients-390.png"), full_page=True)
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)
        buttons = page.locator("button:visible")
        for index in range(buttons.count()):
            self.assertGreaterEqual(buttons.nth(index).bounding_box()["height"], 44)
        page.set_viewport_size({"width": 360, "height": 800})
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 360)
        context.close()


if __name__ == "__main__":
    unittest.main()
