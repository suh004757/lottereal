import os
import shutil
import tempfile
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

try:
    from playwright.sync_api import sync_playwright as _sync_playwright  # type: ignore[import-not-found]
except ImportError:
    _sync_playwright = None


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
PLAYWRIGHT_CACHE = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", Path.home() / "cache" / "ms-playwright"))
CACHED_CHROME = next(iter(sorted(PLAYWRIGHT_CACHE.glob("chromium-*/chrome-linux*/chrome"))), None)
CHROME = os.environ.get("LOTTEREAL_E2E_CHROME") or (
    str(CACHED_CHROME) if CACHED_CHROME and CACHED_CHROME.is_file() else shutil.which("google-chrome") or shutil.which("chromium")
)
LISTING_ID = "3c04f5dd-dcb3-46ca-9332-e7cde6f9b421"
LISTING_TITLE = "Songpa Bangi-dong 3-bedroom short-term residential lease"
INQUIRY_DRAFT = "I am asking about the Bangi-dong short-term residential lease: KRW 690,000 weekly rent and maintenance (KRW 590,000 rent + KRW 100,000 maintenance); known one-week contract amount KRW 1,220,000 including refundable KRW 330,000 deposit and KRW 200,000 cleaning fee; utilities separate."
SCREENSHOT_DIR = Path(os.environ["LOTTEREAL_E2E_SCREENSHOT_DIR"]) if os.environ.get("LOTTEREAL_E2E_SCREENSHOT_DIR") else None


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002
        pass


@unittest.skipUnless(_sync_playwright and CHROME, "Playwright and Chromium are required")
class ShortTermRentalBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(PUBLIC)))
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_english_typography_is_balanced_without_viewport_overflow(self):
        browser_home = Path(tempfile.mkdtemp(prefix="english-type-e2e-"))
        self.addCleanup(shutil.rmtree, browser_home, True)
        env = {
            "HOME": str(browser_home),
            "XDG_CONFIG_HOME": str(browser_home / "config"),
            "XDG_CACHE_HOME": str(browser_home / "cache"),
        }
        sync_playwright = _sync_playwright
        if sync_playwright is None:
            self.skipTest("Playwright is unavailable")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True,
                executable_path=CHROME,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter"],
                env=env,
            )
            routes = (
                ("EN.html", ".intl-hero h1", ".intl-intro"),
                ("songpa-short-term-rental-en.html", ".shortstay-title", ".shortstay-lead"),
                ("short-term-rentals-en.html", ".shortstay-title", ".shortstay-subtitle"),
            )
            for width, height in ((320, 700), (390, 844), (1440, 1000)):
                for route, title_selector, lead_selector in routes:
                    with self.subTest(route=route, width=width):
                        page = browser.new_page(viewport={"width": width, "height": height})
                        page.goto(f"{self.base}/{route}", wait_until="domcontentloaded")
                        self.assertFalse(
                            page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"),
                            (route, width),
                        )
                        metrics = page.locator(title_selector).evaluate("""element => {
                            const style = getComputedStyle(element);
                            const rect = element.getBoundingClientRect();
                            return {
                                fontSize: parseFloat(style.fontSize),
                                lineHeight: parseFloat(style.lineHeight),
                                height: rect.height,
                            };
                        }""")
                        self.assertGreaterEqual(metrics["lineHeight"] / metrics["fontSize"], 1.04)
                        self.assertLessEqual(metrics["fontSize"], 80 if width == 1440 else 52)
                        self.assertLessEqual(metrics["height"], 240 if width == 1440 else 230)
                        lead_width = page.locator(lead_selector).evaluate("element => element.getBoundingClientRect().width")
                        self.assertLessEqual(lead_width, 720)
                        page.close()
            browser.close()

    def test_native_date_fields_and_localized_detail_pages_fit_supported_widths(self):
        browser_home = Path(tempfile.mkdtemp(prefix="shortstay-date-e2e-"))
        self.addCleanup(shutil.rmtree, browser_home, True)
        env = {
            "HOME": str(browser_home),
            "XDG_CONFIG_HOME": str(browser_home / "config"),
            "XDG_CACHE_HOME": str(browser_home / "cache"),
        }
        if SCREENSHOT_DIR:
            SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
        sync_playwright = _sync_playwright
        if sync_playwright is None:
            self.skipTest("Playwright is unavailable")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True,
                executable_path=CHROME,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter"],
                env=env,
            )
            routes = (
                "songpa-short-term-rental.html",
                "songpa-short-term-rental-en.html",
                "songpa-short-term-rental-ja.html",
            )
            for width, height in ((320, 700), (390, 844), (1440, 1000)):
                for route in routes:
                    with self.subTest(route=route, width=width):
                        page = browser.new_page(viewport={"width": width, "height": height})
                        page.route("**/rest/v1/listing_unavailable_periods*", lambda request: request.fulfill(status=200, content_type="application/json", body="[]"))
                        page.goto(f"{self.base}/{route}", wait_until="domcontentloaded")
                        if route == "songpa-short-term-rental.html":
                            page.locator("[data-lease-request]").wait_for(state="visible")
                        if SCREENSHOT_DIR:
                            page.screenshot(path=str(SCREENSHOT_DIR / f"{Path(route).stem}-{width}.png"), full_page=True)
                        self.assertEqual(
                            page.evaluate("document.documentElement.scrollWidth"),
                            page.evaluate("document.documentElement.clientWidth"),
                            (route, width),
                        )
                        if route == "songpa-short-term-rental.html":
                            starts = page.locator('input[name="startsOn"]')
                            ends = page.locator('input[name="endsOn"]')
                            self.assertEqual(starts.get_attribute("type"), "date")
                            self.assertEqual(ends.get_attribute("type"), "date")
                            if width == 320:
                                start = starts.get_attribute("min")
                                self.assertRegex(start or "", r"^\d{4}-\d{2}-\d{2}$")
                                end = page.evaluate("""start => {
                                    const date = new Date(`${start}T00:00:00Z`);
                                    date.setUTCDate(date.getUTCDate() + 6);
                                    return date.toISOString().slice(0, 10);
                                }""", start)
                                starts.fill(start)
                                starts.dispatch_event("change")
                                self.assertEqual(ends.input_value(), end)
                                quote = page.locator("[data-lease-quote]").inner_text()
                                self.assertIn("7일", quote)
                                self.assertIn("690,000원", quote)
                        page.close()
            browser.close()

    def test_responsive_geometry_localized_routes_and_english_prefill(self):
        browser_home = Path(tempfile.mkdtemp(prefix="shortstay-e2e-"))
        self.addCleanup(shutil.rmtree, browser_home, True)
        env = {
            "HOME": str(browser_home),
            "XDG_CONFIG_HOME": str(browser_home / "config"),
            "XDG_CACHE_HOME": str(browser_home / "cache"),
        }
        sync_playwright = _sync_playwright
        if sync_playwright is None:
            self.skipTest("Playwright is unavailable")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True,
                executable_path=CHROME,
                args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter"],
                env=env,
            )
            for width, height in ((320, 700), (390, 844), (1440, 1000)):
                for route in ("songpa-short-term-rental-en.html", "songpa-short-term-rental-ja.html", "short-term-rentals-en.html", "short-term-rentals-ja.html"):
                    page = browser.new_page(viewport={"width": width, "height": height})
                    page.goto(f"{self.base}/{route}", wait_until="domcontentloaded")
                    self.assertFalse(page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), (route, width))
                    if route.startswith("songpa-"):
                        self.assertEqual(page.locator(".shortstay-gallery__item").count(), 13)
                    else:
                        self.assertGreaterEqual(page.locator(".shortstay-listing").count(), 1)
                    page.close()

            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.add_init_script("window.localStorage.setItem('lr_analytics_choice', 'allowed');")
            page.goto(f"{self.base}/songpa-short-term-rental-en.html", wait_until="domcontentloaded")
            page.locator("[data-shortstay-inquiry]").first.click()
            open_events = page.evaluate("""() => (window.dataLayer || [])
                .map((entry) => Array.from(entry))
                .filter((entry) => entry[0] === 'event' && entry[1] === 'knowledge_widget_open')""")
            self.assertEqual(len(open_events), 1)
            context = page.locator(".lr-inquiry-chat__listing-context")
            context.wait_for(state="attached")
            self.assertIn(LISTING_TITLE, context.inner_text())
            self.assertIn(LISTING_ID, page.content())
            page.locator('[data-chat-form][data-field="name"] .is-secondary').click()
            phone = page.locator('[data-chat-form][data-field="phone"]')
            phone.locator("input").fill("+82 10 1234 5678")
            phone.locator('button[type="submit"]').click()
            page.locator('[data-chat-choice="anytime"]').click()
            self.assertEqual(page.locator('[data-chat-form][data-field="message"] textarea').input_value(), INQUIRY_DRAFT)
            page.close()

            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.route("**/js/knowledgeWidget.js", lambda route: route.abort())
            page.goto(f"{self.base}/songpa-short-term-rental-en.html", wait_until="domcontentloaded")
            page.locator("[data-shortstay-inquiry]").first.click()
            page.wait_for_timeout(200)
            self.assertEqual(page.evaluate("window.location.pathname"), "/contact.html")
            self.assertEqual(page.evaluate("window.location.hash"), "#inquiry-options")
            page.close()

            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(f"{self.base}/songpa-short-term-rental-ja.html", wait_until="domcontentloaded")
            self.assertGreaterEqual(page.locator('a[href="contact.html#inquiry-options"]').count(), 1)
            self.assertGreaterEqual(page.locator('a[href="tel:050714025055"]').count(), 1)
            self.assertEqual(page.locator("[data-open-guided-inquiry]").count(), 0)
            page.close()
            browser.close()


if __name__ == "__main__":
    unittest.main()
