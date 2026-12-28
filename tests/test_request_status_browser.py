import os
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

TOKEN = 'a' * 64
OWNER = 'b' * 64
LISTINGS = [
    dict(id='00000000-0000-4000-8000-000000000153', title='합성 매물 하나', site='lotte'),
    dict(id='00000000-0000-4000-8000-000000000253', title='합성 매물 둘', site='jamsilsari'),
]
# Keys match the response contract asserted by verify-053-request-status.sql.
SEEK = dict(kind='seek', transaction_type='월세', places=['잠실동', '삼전동'], amount=12000, monthly=150,
            status='searching', ended_by_self=False, listings=LISTINGS,
            checkpoint=dict(result='no_match', next_on='2026-12-29'),
            history=[dict(status='new', date='2026-12-20'), dict(status='searching', date='2026-12-22')])
REQUEST = dict(kind='owner', transaction_type='매매', places=[], amount=125000, monthly=None,
               status='rejected', ended_by_self=False, listings=[], history=[dict(status='new', date='2026-12-20')])


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class RequestStatusBrowserTest(unittest.TestCase):
    def test_status_page_at_both_widths(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC))) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                with sync_playwright() as pw:
                    with pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage']) as browser:
                        for width in (360, 390, 1280):
                            with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                                self.exercise(context, f'http://127.0.0.1:{server.server_port}', width)
            finally:
                server.shutdown()
                worker.join()

    def exercise(self, context, base, width):
        from playwright.sync_api import expect
        calls, state, fail = [], dict(SEEK), []

        def rpc(route):
            args = route.request.post_data_json
            self.assertNotIn(args['p_token'], route.request.url)
            self.assertNotIn('referer', route.request.headers)
            if args['p_token'] == OWNER:
                return route.fulfill(json=REQUEST)
            if args['p_token'] != TOKEN:
                return route.fulfill(content_type='application/json', body='null')
            if 'p_ended' in args:
                if fail:
                    fail.pop()
                    return route.fulfill(status=503, body='')
                calls.append(args['p_ended'])
                state.update(ended_by_self=args['p_ended'], status='done' if args['p_ended'] else 'searching',
                             listings=[] if args['p_ended'] else LISTINGS)
            return route.fulfill(json=state)

        context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
        context.route('**/js/config/appConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=
                      'export const APP_CONFIG={SUPABASE_URL: location.origin, SUPABASE_KEY:"test-only"}'))
        context.route('**/listing*.html?id=*', lambda r: r.fulfill(content_type='text/html', body='<h1>listing</h1>'))
        context.route('**/rest/v1/rpc/pf_request_status_*', rpc)
        page = context.new_page()
        page.set_default_timeout(8000)
        url = base + '/jamsilsari/status.html'
        page.goto(url + '#' + TOKEN)
        expect(page.get_by_role('heading', name='잠실동, 삼전동')).to_be_visible()
        self.assertEqual(page.url, url)
        expect(page.locator('#request-price')).to_have_text('보증금 1억 2,000만원, 월 150만원')
        expect(page.locator('#request-price-label')).to_have_text('예산')
        expect(page.locator('#status-history [aria-current]')).to_contain_text('매물을 찾고 있어요')
        expect(page.locator('#checkpoint-result')).to_have_text('조건에 맞는 매물을 아직 찾지 못했어요.')
        expect(page.locator('#checkpoint-date')).to_have_attribute('datetime', '2026-12-29')
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if captures := os.environ.get('LOTTEREAL_OWNER_CAPTURES'):
            page.screenshot(path=str(Path(captures) / f'request-status-{width}.png'), full_page=True)
        for title, path in (('합성 매물 하나', '/listing-detail.html?id='), ('합성 매물 둘', '/jamsilsari/listing.html?id=')):
            page.get_by_role('link', name=title).click()
            page.wait_for_url(base + path + '*')
            page.go_back()
            expect(page.get_by_role('heading', name='잠실동, 삼전동')).to_be_visible()
        page.reload()
        expect(page.get_by_role('heading', name='잠실동, 삼전동')).to_be_visible()

        fail.append(True)
        page.get_by_role('button', name='집을 구했거나').click()
        self.assertEqual(calls, [])
        page.get_by_role('button', name='끝내기', exact=True).click()
        expect(page.locator('#status-message')).to_contain_text('잠시 뒤 다시 누르거나')
        page.get_by_role('button', name='끝내기', exact=True).click()
        expect(page.get_by_text('내가 이 요청을 끝냈어요.')).to_be_visible()
        expect(page.locator('#status-listings')).to_be_hidden()
        page.get_by_role('button', name='종료 되돌리기').click()
        expect(page.get_by_role('link', name='합성 매물 하나')).to_be_visible()
        self.assertEqual(calls, [True, False])

        page = context.new_page()
        page.goto(url + '#' + OWNER)
        expect(page.locator('#request-price')).to_have_text('12억 5,000만원')
        expect(page.locator('#owner-help')).to_contain_text('전화해 확인해 주세요')
        expect(page.locator('#seek-actions')).to_be_hidden()
        page = context.new_page()
        page.goto(url + '#' + 'c' * 64)
        expect(page.get_by_role('heading', name='진행 상황을 확인할 수 없어요')).to_be_visible()
