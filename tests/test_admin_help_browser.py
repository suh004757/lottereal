from __future__ import annotations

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
except ImportError:  # CI의 기본 Python에는 Playwright가 없다.
    sync_playwright = None


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
CHROME = os.environ.get("LOTTEREAL_E2E_CHROME", "/opt/data/cache/ms-playwright/chromium-1248/chrome-linux64/chrome")

FIXTURE = """
<main>
  <section id="dashboard-section" class="admin-section active"><div class="admin-hero"><h1>오늘 할 일</h1></div></section>
  <section id="properties-section" class="admin-section"><div class="admin-section__header"><div><h1>우리 매물</h1></div><button>매물 추가</button></div><form><input name="title"></form></section>
  <section id="inquiries-section" class="admin-section"><div class="admin-section__header"><div><h1>손님 문의</h1></div></div></section>
</main>
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), "Synthetic Chromium is required")
class AdminHelpBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(PUBLIC)))
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.browser_home = Path(tempfile.mkdtemp(prefix="admin-help-browser-"))
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            executable_path=CHROME,
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter"],
            env={
                **os.environ,
                "HOME": str(cls.browser_home),
                "XDG_CONFIG_HOME": str(cls.browser_home / "config"),
                "XDG_CACHE_HOME": str(cls.browser_home / "cache"),
            },
        )

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.browser_home, ignore_errors=True)

    def mount(self, page, *, storage_throws=False):
        page.goto(f"{self.base}/admin/login.html", wait_until="domcontentloaded")
        if storage_throws:
            page.evaluate("""() => {
              Storage.prototype.getItem = () => { throw new DOMException('blocked', 'SecurityError'); };
              Storage.prototype.setItem = () => { throw new DOMException('blocked', 'SecurityError'); };
            }""")
        page.set_content(FIXTURE)
        page.add_style_tag(url=f"{self.base}/css/admin-theme.css")
        page.add_style_tag(url=f"{self.base}/css/admin-help.css")
        page.evaluate("""async () => {
          const {mountAdminHelp} = await import('/js/adminHelp.mjs');
          window.helpController = mountAdminHelp({root: document, firstVisit: true});
        }""")

    def test_first_login_once_and_return_login_stays_closed(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        self.mount(page)
        self.assertTrue(page.get_by_role("heading", name="관리자 화면 안내").is_visible())
        page.get_by_role("button", name="건너뛰기").click()
        self.assertEqual(page.evaluate("localStorage.getItem('lr-admin-guide-seen-v1')"), "1")
        page.reload(wait_until="domcontentloaded")
        self.mount(page)
        self.assertEqual(page.locator('[data-admin-help-dialog]:not([hidden])').count(), 0)
        context.close()

    def test_escape_restores_focus_and_form_value_is_retained(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        page.goto(f"{self.base}/admin/login.html")
        page.evaluate("localStorage.setItem('lr-admin-guide-seen-v1', '1')")
        page.set_content(FIXTURE)
        page.add_style_tag(url=f"{self.base}/css/admin-theme.css")
        page.add_style_tag(url=f"{self.base}/css/admin-help.css")
        page.evaluate("import('/js/adminHelp.mjs').then(({mountAdminHelp}) => mountAdminHelp({root: document, firstVisit: true}))")
        title = page.locator('input[name="title"]')
        title.fill("작성 중인 합성 매물")
        button = page.locator('#properties-section [data-admin-help-open]')
        button.focus()
        button.click()
        self.assertTrue(page.get_by_role("heading", name="우리 매물 도움말").is_visible())
        panel = page.locator(".admin-help-panel")
        box = panel.bounding_box()
        self.assertGreaterEqual(box["x"], 1280 - 421)
        self.assertLessEqual(box["x"] + box["width"], 1280)
        page.keyboard.press("Shift+Tab")
        self.assertTrue(page.get_by_role("button", name="처음 안내 다시 보기").evaluate("node => document.activeElement === node"))
        page.keyboard.press("Escape")
        self.assertTrue(button.evaluate("node => document.activeElement === node"))
        self.assertEqual(title.input_value(), "작성 중인 합성 매물")
        context.close()

    def test_storage_errors_do_not_break_guide_or_mobile_fullscreen(self):
        context = self.browser.new_context(viewport={"width": 390, "height": 844})
        page = context.new_page()
        self.mount(page, storage_throws=True)
        dialog = page.locator('[data-admin-help-dialog]:not([hidden])')
        self.assertTrue(dialog.is_visible())
        box = dialog.bounding_box()
        self.assertLessEqual(abs(box["width"] - 390), 1)
        page.get_by_role("button", name="건너뛰기").click()
        help_button = page.locator('#dashboard-section [data-admin-help-open]')
        help_button.click()
        self.assertTrue(page.get_by_role("button", name="처음 안내 다시 보기").is_visible())
        page.get_by_role("button", name="닫기", exact=True).click()
        self.assertTrue(help_button.evaluate("node => document.activeElement === node"))
        context.close()


if __name__ == "__main__":
    unittest.main()
