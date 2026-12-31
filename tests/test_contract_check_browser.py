import os
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_international_browser_e2e import CHROME, PUBLIC, QuietHandler, sync_playwright


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class ContractCheckBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC)))
        cls.addClassCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.origin = f'http://127.0.0.1:{server.server_port}'
        cls.url = cls.origin + '/jamsilsari/contract-check.html'

    def test_private_entry_geometry_results_and_reset(self):
        with sync_playwright() as runtime, runtime.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for width in (360, 390, 1280):
                with self.subTest(width=width), browser.new_context(
                    viewport={'width': width, 'height': 900}, locale='ko-KR', service_workers='block',
                ) as context:
                    self.check_viewport(context, width)

    def check_viewport(self, context, width):
        external = []

        def local_only(route):
            if route.request.url.startswith(self.origin + '/'):
                route.continue_()
            else:
                external.append(route.request.url)
                route.abort()

        context.route('**/*', local_only)
        # Observe writes even if their effects are erased before the end of the test.
        context.add_init_script('''
          window.contractTestWrites = [];
          for (const [proto,name] of [[Storage.prototype,'setItem'],[Storage.prototype,'removeItem'],
              [Storage.prototype,'clear'],[IDBFactory.prototype,'open'],[CacheStorage.prototype,'open']]) {
            const method = proto[name];
            proto[name] = function(...args) {
              contractTestWrites.push(name);
              return method.apply(this,args);
            };
          }
        ''')
        page = context.new_page()
        requests, logs, errors = [], [], []
        page.on('request', lambda req: requests.append((req.method, req.url, req.post_data)))
        page.on('console', lambda message: logs.append(message.text))
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(self.url, wait_until='networkidle')
        page.evaluate('document.fonts.ready.then(() => true)')
        self.assertEqual(external, [])
        scripts = {url.rsplit('/',1)[-1] for method, url, _ in requests if method=='GET' and url.endswith('.mjs')}
        self.assertEqual(scripts, {'contractCheck.mjs','contractCheckPage.mjs'})
        requests.clear()

        page.select_option('#contract-type', 'rent')
        self.assertTrue(page.locator('#rent').is_visible())
        page.select_option('#contract-type', 'sale')
        self.assertFalse(page.locator('#rent').is_visible())
        self.assertFalse(page.locator('#start').is_visible())
        self.assertEqual(page.locator('label[for=total]').inner_text(), '매매대금')
        page.select_option('#contract-type', 'lease')
        page.select_option('#period-choice', 'custom')
        self.assertTrue(page.locator('#period').is_visible())
        page.fill('#period', '18')
        page.select_option('#period-choice', '12')
        self.assertFalse(page.locator('#period').is_visible())
        for key, value in {'total':'3억5천', 'totalWords':'삼억오천만원', 'down':'3500만', 'balance':'3억 1400만',
                           'signed':'20240227', 'middleDate':'2024-02-30', 'balanceDate':'2024-02-29',
                           'start':'2024-02-29', 'end':'2025-02-28'}.items():
            page.fill('#' + key, value)
        self.assertEqual(page.locator('#total-preview').inner_text(), '3억 5,000만 원')
        page.locator('#total').press('Enter')
        self.assertEqual(page.url,self.url)
        page.get_by_role('button', name='맞는지 보기').click()
        self.assertEqual(page.evaluate('document.activeElement.id'), 'contract-result-title')
        self.assertIn('100만 원 적어요',page.locator('#fix-results').inner_text())
        self.assertIn('맞춰 보지 못했어요',page.locator('#check-results').inner_text())
        self.assertEqual(page.locator('#contract-results a[href="seek.html"]').count(), 1)
        self.assertEqual(page.locator('#contract-results a[href="tel:050714025055"]').count(), 1)
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), width)
        self.assertEqual(page.locator('body').bounding_box()['width'], width)
        self.assertEqual(page.locator('#main :is(input,select,button)').evaluate_all('''nodes => nodes.filter(n => n.getClientRects().length).filter(n => n.getBoundingClientRect().height < 44 || parseFloat(getComputedStyle(n).fontSize) < 16).map(n => n.id)'''), [])

        shots = os.environ.get('LOTTEREAL_CONTRACT_SHOTS')
        if shots and width in (360,1280):
            output = Path(shots)
            output.mkdir(parents=True, exist_ok=True)
            panel = page.locator('#contract-results')
            padding = 80 if width==1280 else 16
            height = int(panel.bounding_box()['height']) + padding + 24
            page.set_viewport_size({'width':width,'height':height})
            panel.evaluate('(panel,padding) => window.scrollBy(0,panel.getBoundingClientRect().top-padding)',padding)
            page.screenshot(path=str(output / f'contract-check-{width}.png'), animations='disabled')

        page.get_by_role('button',name='잔금 칸으로 가기',exact=True).click()
        self.assertEqual(page.evaluate('document.activeElement.id'), 'balance')
        page.fill('#balance','3억 1500만')
        self.assertFalse(page.locator('#contract-results').is_visible())
        page.fill('#middleDate','')
        page.get_by_role('button', name='맞는지 보기').click()
        self.assertIn('적어 주신 숫자끼리는 맞아요.',page.locator('#contract-summary').inner_text())
        page.get_by_role('button', name='모두 지우기').click()
        self.assertEqual(page.evaluate('document.activeElement.id'),'contract-type')
        self.assertTrue(all(value=='' for value in page.locator('input').evaluate_all('nodes => nodes.map(n => n.value)')))
        self.assertFalse(page.locator('#contract-results').is_visible())
        self.assertEqual(page.evaluate('''async () => ({
            local:localStorage.length, session:sessionStorage.length, cookies:document.cookie,
            db:await indexedDB.databases(), cache:await caches.keys(), writes:contractTestWrites,
        })'''), {'local':0,'session':0,'cookies':'','db':[],'cache':[],'writes':[]})
        self.assertEqual(page.url,self.url)
        self.assertEqual(requests, [])
        self.assertEqual(external, [])
        self.assertEqual(logs, [])
        self.assertEqual(errors, [])
