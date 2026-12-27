from __future__ import annotations

import json
import os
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
CAPTURES = Path(os.environ.get("LOTTEREAL_ALERT_CAPTURES", "/opt/data/cache/scratch/lr-phone-alert-captures"))
TOKEN, CODE, DEVICE = "a" * 64, "AB12CD34EF56", "d" * 64
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"
# Headless Chromium has no push service, so only subscribe() is replaced.
FAKE_SUBSCRIBE = """
  PushManager.prototype.subscribe = async options => {
    if (!options.userVisibleOnly || options.applicationServerKey.length !== 65) throw new Error('bad options');
    return { endpoint: 'https://fcm.googleapis.com/fcm/send/fixture',
      toJSON: () => ({ keys: { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) } }) };
  };
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), "Chromium and Playwright are required")
class PhoneAlertBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(PUBLIC)))
        Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.url = f"{cls.base}/admin/phone-alert.html"
        cls.home = Path(tempfile.mkdtemp(prefix="phone-alert-browser-"))
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            executable_path=CHROME, headless=True,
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

    def open(self, *, agent=None, fragment=f"#token={TOKEN}&code={CODE}", key="B" + "A" * 86, granted=True):
        context = self.browser.new_context(viewport={"width": 390, "height": 844}, **({"user_agent": agent} if agent else {}))
        self.addCleanup(context.close)
        if granted:
            context.grant_permissions(["notifications"], origin=self.base)
        page = context.new_page()
        page.add_init_script(FAKE_SUBSCRIBE)
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(self.base) else route.abort())
        page.route("**/js/alertConfig.mjs", lambda route: route.fulfill(
            content_type="text/javascript", body="export const ALERT_CONFIG = " + json.dumps({"VAPID_PUBLIC_KEY": key})))
        self.errors = []
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.goto(self.url + fragment, wait_until="networkidle")
        self.assertNotIn("#", page.url)
        return page

    def heading(self, page, text, capture=None):
        page.get_by_role("heading", name=text).wait_for(timeout=5000)
        self.assertEqual(page.locator("[data-view]:visible").count(), 1)
        for width, height in ((1280, 900), (390, 844)):
            page.set_viewport_size({"width": width, "height": height})
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), width)
            if capture:
                page.screenshot(path=str(CAPTURES / f"phone-{capture}-{width}.png"), full_page=True)
        self.assertEqual(self.errors, [])

    def test_each_phone_gets_one_instruction(self):
        self.heading(self.open(key=""), "폰 알림은 준비 중입니다")
        self.heading(self.open(agent=IPHONE + " KAKAOTALK 11.0"), "사파리나 크롬에서 열어 주세요", "inapp")
        page = self.open(agent=IPHONE)
        self.heading(page, "홈 화면에 먼저 추가해 주세요", "iphone")
        self.assertEqual(page.locator("[data-manual-code]").inner_text(), CODE)

    def test_register_with_code_test_and_turn_off(self):
        calls, queued = [], [True, False]
        page = self.open(fragment="")

        def rpc(route):
            body = route.request.post_data_json
            calls.append(body)
            if "p_credential" in body:
                result = {"device_token": DEVICE}
            else:
                result = {"status": {"active": True}, "disable": {"active": False}}.get(body["p_action"])
                result = result or {"active": True, "queued": queued.pop(0)}
            route.fulfill(content_type="application/json", body=json.dumps(result))

        page.route("**/rest/v1/rpc/pf_phone_*", rpc)
        self.heading(page, "새 접수를 폰에서 확인하세요", "code")
        page.get_by_role("button", name="이 폰으로 알림 받기").click()
        self.assertEqual(calls, [])
        page.get_by_label("연결 번호").fill("ab12-cd34-ef56")
        page.get_by_role("button", name="이 폰으로 알림 받기").click()
        self.heading(page, "이 폰으로 알림을 받고 있습니다", "active")
        self.assertEqual(calls[0]["p_credential"], CODE)
        page.reload(wait_until="networkidle")
        self.heading(page, "이 폰으로 알림을 받고 있습니다")
        page.get_by_role("button", name="시험 알림 보내기").click()
        page.get_by_text("시험 알림을 요청했습니다.").wait_for()
        page.get_by_role("button", name="시험 알림 보내기").click()
        page.get_by_text("조금 전에 요청했습니다.").wait_for()
        page.get_by_role("button", name="이 폰 알림 끄기").click()
        self.heading(page, "새 접수를 폰에서 확인하세요")
        self.assertTrue(page.get_by_label("연결 번호").is_visible())

    def test_network_failure_keeps_link_and_refusal_does_not(self):
        page = self.open()
        answers = [None, "null"]

        def rpc(route):
            answer = answers.pop(0)
            route.abort() if answer is None else route.fulfill(content_type="application/json", body=answer)

        page.route("**/rest/v1/rpc/pf_phone_*", rpc)
        page.get_by_role("button", name="이 폰으로 알림 받기").click()
        page.get_by_text("연결하지 못했습니다.").wait_for()
        page.get_by_role("button", name="이 폰으로 알림 받기").click()
        self.heading(page, "이 연결 링크를 사용할 수 없습니다", "invalid")

    def test_two_alerts_stay_separate_and_ignore_sent_addresses(self):
        page = self.open()
        cdp = page.context.new_cdp_session(page)
        seen = []
        cdp.on("ServiceWorker.workerRegistrationUpdated", lambda event: seen.extend(event["registrations"]))
        cdp.send("ServiceWorker.enable")
        page.evaluate("""async () => {
          await navigator.serviceWorker.register('/admin/phone-alert-sw.js', {scope: '/admin/phone-alert.html'});
          await navigator.serviceWorker.ready;
        }""")
        page.wait_for_timeout(300)
        registration = next(item for item in seen if item["scopeURL"].endswith("/admin/phone-alert.html"))
        for title, route in (("새 집 구해요 접수 1건", "seeks"), ("새 집 구해요 접수 2건", "https://example.com/")):
            cdp.send("ServiceWorker.deliverPushMessage", {
                "origin": self.base, "registrationId": registration["registrationId"],
                "data": json.dumps({"title": title, "body": "내용", "route": route}),
            })
        page.wait_for_timeout(500)
        shown = page.evaluate("""async () => (await (await navigator.serviceWorker.ready).getNotifications())
          .map(item => [item.title, item.data.route])""")
        self.assertEqual(sorted(shown), [["새 집 구해요 접수 1건", "seeks"], ["새 집 구해요 접수 2건", "members"]])


if __name__ == "__main__":
    unittest.main()
