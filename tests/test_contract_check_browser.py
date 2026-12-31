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

    def test_pdf_is_read_on_the_device_and_nothing_is_requested_elsewhere(self):
        with sync_playwright() as runtime, runtime.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            with browser.new_context(viewport={'width': 390, 'height': 900}, locale='ko-KR', service_workers='block') as context:
                # A page of its own: the checker's strict policy would keep the Korean font out of the sample.
                context.route('**/sample-contract.html', lambda route: route.fulfill(content_type='text/html; charset=utf-8', body='''<!doctype html>
                  <style>@font-face{font-family:K;src:url(/fonts/pretendard-register.woff2)}
                  body{font:14px K} td{padding:4px 14px}</style><h2>부동산(주거용) 임대차 전자계약서</h2><p>전세</p><table>
                  <tr><td>보 증 금<td>금 이억일천만 원정 (₩ 220,000,000 원)<tr><td>계 약 금<td>금 일천만 원정은 계약시에 지불하고 영수함.
                  <tr><td>잔 금<td>금 이억 원정은 2027년 03월 02일에 지불한다.</table>'''))
                maker = context.new_page()
                maker.goto(self.origin + '/sample-contract.html', wait_until='networkidle')
                maker.evaluate('document.fonts.ready.then(() => true)')
                contract = maker.pdf()
                maker.close()
                page = context.new_page()
                outside, errors = [], []
                page.on('request', lambda req: outside.append(req.url) if not req.url.startswith(self.origin + '/jamsilsari/') and not req.url.startswith(self.origin + '/fonts/') or req.method != 'GET' else None)
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(self.url, wait_until='networkidle')
                outside.clear()
                page.set_input_files('#contract-pdf', {'name': 'sample.pdf', 'mimeType': 'application/pdf', 'buffer': contract})
                page.get_by_text('읽은 숫자를 아래 칸에 넣었어요.').wait_for()
                self.assertEqual(page.input_value('#total'), '220,000,000')
                self.assertEqual(page.input_value('#balanceDate'), '2027-03-02')
                self.assertIn('숫자는 2억 2,000만 원, 한글은 2억 1,000만 원', page.locator('#fix-results').inner_text())
                page.set_input_files('#contract-pdf', {'name': 'broken.pdf', 'mimeType': 'application/pdf', 'buffer': b'not a pdf'})
                page.get_by_text('이 PDF는 열지 못했어요.').wait_for()
                self.assertEqual(page.input_value('#total'), '')
                self.assertFalse(page.locator('#contract-results').is_visible())
                self.assertEqual(outside, [])
                self.assertEqual(errors, [])

    def test_staff_page_marks_clauses_and_keeps_nothing(self):
        with sync_playwright() as runtime, runtime.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for width in (360, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}, locale='ko-KR', service_workers='block') as context:
                    outside = []
                    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(self.origin + '/') else (outside.append(route.request.url), route.abort()))
                    context.route('**/js/services/authService.js', lambda route: route.fulfill(content_type='text/javascript', body=                        "export const getCurrentSessionUser = async () => ({app_metadata:{role:'admin'}}); export const signOutAdmin = async () => {};"))
                    page = context.new_page()
                    page.goto(self.origin + '/admin/contract-check.html', wait_until='networkidle')
                    outside.clear()
                    page.fill('#contract-notes', '1. 임차인은 전입신고를 하지 않는다.\n2. 반려동물은 키우지 않는다.\n3. 임대인은 전세자금대출에 협조한다.')
                    page.get_by_role('button', name='확인하기').click()
                    self.assertEqual(page.locator('#contract-findings li').count(), 2)
                    self.assertIn('특약 1번, 전입신고와 확정일자', page.locator('#contract-findings').inner_text())
                    self.assertIn('주택임대차보호법 제3조', page.locator('#contract-findings').inner_text())
                    self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), width)
                    shots = os.environ.get('LOTTEREAL_CONTRACT_SHOTS')
                    if shots:
                        Path(shots).mkdir(parents=True, exist_ok=True)
                        page.screenshot(path=str(Path(shots) / f'admin-contract-{width}.png'), full_page=True, animations='disabled')
                    page.get_by_role('button', name='모두 지우기').click()
                    self.assertEqual(page.input_value('#contract-notes'), '')
                    self.assertFalse(page.locator('#contract-results').is_visible())
                    self.assertEqual(outside, [])
                    self.assertEqual(page.evaluate('localStorage.length + sessionStorage.length'), 0)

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
        self.assertEqual(scripts, {'contractCheck.mjs','contractCheckPage.mjs','contractFindings.mjs'})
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
        self.assertIn('100만 원 모자라요',page.locator('#fix-results').inner_text())
        self.assertIn('달력에 없는 날',page.locator('#fix-results').inner_text())
        self.assertEqual(page.locator('#contract-results li button').count(), 0)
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

        page.fill('#balance','3억 1500만')
        self.assertFalse(page.locator('#contract-results').is_visible())
        page.fill('#middleDate','')
        page.get_by_role('button', name='맞는지 보기').click()
        self.assertIn('적힌 숫자끼리는 맞아요.',page.locator('#contract-summary').inner_text())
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
