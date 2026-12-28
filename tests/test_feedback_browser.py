"""One local feedback browser journey; no network outside the fixture."""
import json
import os
import unittest
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_international_browser_e2e import CHROME, sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / 'public'


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class FeedbackBrowserTest(unittest.TestCase):
    def test_feedback_journey(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=PUBLIC))
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        origin = f'http://127.0.0.1:{server.server_port}'
        captured = []
        with sync_playwright() as api:
            chrome = api.chromium.launch(executable_path=os.getenv('LOTTEREAL_E2E_CHROME'), args=['--no-sandbox'])
            page = chrome.new_page(viewport={'width': 360, 'height': 800})
            page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(origin + '/') else route.abort())
            page.route('**/js/client.mjs', lambda route: route.fulfill(content_type='text/javascript', body='''
              export const getClient = () => ({rpc: async (name, args) => {
                await fetch('/fake-feedback', {method:'POST',body:JSON.stringify({name,args})});
                return {error:null};
              }});
            '''))

            def accept(route):
                captured.append(json.loads(route.request.post_data))
                route.fulfill(body='OK')

            page.route('**/fake-feedback', accept)
            page.goto(origin + '/jamsilsari/feedback.html?from=listing')
            self.assertIn('noindex', page.locator('meta[name=robots]').get_attribute('content'))
            for width in (360, 390, 1280):
                page.set_viewport_size({'width': width, 'height': 800})
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)
                heights = page.locator('.feedback-options label, #feedback-form button').evaluate_all(
                    'nodes => nodes.map(node => node.getBoundingClientRect().height)')
                self.assertGreaterEqual(min(heights), 44)
            contrasts = page.locator('.feedback-main h1, .feedback-main legend, .feedback-options label, #feedback-help, #feedback-help a, #feedback-count, #feedback-form button').evaluate_all('''
              nodes => nodes.map(node => {
                const luminance = css => {
                  const rgb = css.match(/\\d+(?:\\.\\d+)?/g).slice(0,3).map(n => n / 255);
                  const linear = rgb.map(n => n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4);
                  return .2126*linear[0] + .7152*linear[1] + .0722*linear[2];
                };
                let box = node;
                while (getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') box = box.parentElement;
                const [dark,light] = [luminance(getComputedStyle(node).color),luminance(getComputedStyle(box).backgroundColor)].sort((a,b) => a-b);
                return (light+.05)/(dark+.05);
              })
            ''')
            self.assertGreaterEqual(min(contrasts), 4.5)
            page.set_viewport_size({'width': 360, 'height': 800})
            choice = page.get_by_role('radio', name='불편해요')
            choice.focus()
            page.keyboard.press('ArrowRight')
            self.assertTrue(page.get_by_role('radio', name='잘못된 내용이 있어요').is_checked())
            content = page.get_by_role('textbox', name='내용')
            content.fill('시험 000-0000 0000')
            page.get_by_role('button', name='보내기').click()
            self.assertIn('전화번호처럼 보이는 숫자', page.get_by_role('alert').inner_text())
            self.assertEqual(captured, [])
            content.fill('시험으로 남긴 의견이에요')
            expected = 500 - len(content.input_value())
            self.assertIn(str(expected), page.locator('#feedback-count').inner_text())
            page.get_by_role('button', name='보내기').click()
            thanks = page.get_by_role('heading', name='의견 고마워요. 읽어 보고 고칠게요.')
            thanks.wait_for()
            self.assertTrue(thanks.evaluate('node => document.activeElement === node'))
            self.assertEqual(captured, [{'name': 'pf_submit_feedback', 'args': {
                'p_kind': 'incorrect', 'p_content': '시험으로 남긴 의견이에요', 'p_from': 'listing',
            }}])
            page.set_viewport_size({'width': 1280, 'height': 800})
            self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 1280)
            self.assertGreaterEqual(page.get_by_role('link', name='매물 둘러보기').bounding_box()['height'], 44)
            chrome.close()
