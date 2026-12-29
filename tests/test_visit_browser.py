"""Public and broker UI checks, entirely on synthetic fixtures."""
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
import unittest
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_listing_number_browser import AD, OWN, CLIENT

ORIGIN = 'http://127.0.0.1'
TOKEN = '7' * 64
CLIENT = CLIENT.replace("async rpc(name){", "async rpc(name,args){if(name==='pf_submit_visit_with_status'){window.submitted=args;return {data:{token:'" + TOKEN + "'}};}")


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class VisitBrowserTest(unittest.TestCase):
    def run_at(self, width, check):
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            with browser.new_context(viewport={'width': width, 'height': 900}) as context:
                page = context.new_page()
                page.set_default_timeout(5000)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                check(context, page)
                self.assertEqual(errors, [])

    def snap(self, page, name, capture=True):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0, name)
        if capture and (target := os.environ.get('VISIT_074_CAPTURES')):
            page.screenshot(path=str(Path(target) / (name + '.png')), full_page=True,
                            mask=[page.locator('body:not([data-page="visit"]) footer .status-wrap > p').nth(3),
                                  page.locator('footer .disclosure > p').nth(2), page.locator('.contact-disclosure')], mask_color='#1e3a5f')

    def fixture(self, context, state, enabled):
        def route(r):
            url = urlsplit(r.request.url)
            if url.hostname != '127.0.0.1':
                return r.abort()
            if url.path == '/js/config/appConfig.js':
                return r.fulfill(body="export const APP_CONFIG={SUPABASE_URL:location.origin,SUPABASE_KEY:'test-only'}", content_type='text/javascript')
            if url.path == '/jamsilsari/js/client.mjs':
                return r.fulfill(body=CLIENT, content_type='text/javascript')
            if url.path.startswith('/rest/v1/rpc/'):
                name = url.path.rsplit('/', 1)[-1]
                if name == 'pf_visit_enabled':
                    return r.fulfill(status=404, body='') if enabled[0] is None else r.fulfill(json=enabled[0])
                if name == 'pf_request_status_read':
                    return r.fulfill(content_type='application/json', body='null')
                args = r.request.post_data_json
                self.assertEqual(args['p_token'], TOKEN)
                self.assertNotIn('referer', r.request.headers)
                if name == 'pf_visit_status_change':
                    self.assertEqual(args['p_revision'], state['revision'])
                    if args['p_action'] == 'reschedule':
                        state.update(status='new', days=args['p_days'], times=args['p_times'], reason=None)
                    else:
                        self.assertEqual(args['p_action'], 'cancel')
                        state.update(status='cancelled')
                    state['revision'] += 1
                return r.fulfill(json=state)
            if url.path == '/visit-admin-fixture.html':
                return r.fulfill(body='<section data-admin-visits></section>', content_type='text/html')
            path = (PUBLIC / url.path.lstrip('/')).resolve()
            if path.is_relative_to(PUBLIC) and path.is_file():
                return r.fulfill(path=path, content_type='text/javascript' if path.suffix in ('.js', '.mjs') else None)
            return r.fulfill(status=404)
        context.route('**/*', route)

    def visit(self, context, page, width):
        from playwright.sync_api import expect
        state: dict[str, Any] = dict(kind='visit', status='new', listing_id=AD, listing_number='시험 1번', transaction_type='전세',
                     dong='삼전동', amount=12300, monthly=None, revision=0, available=True, reason=None,
                     days=[], times=[], passed=False)
        self.fixture(context, state, [True])
        page.goto(ORIGIN + '/jamsilsari/listing.html?id=' + AD)
        bar = page.locator('.detail-actions')
        start = bar.get_by_role('link', name='이 집 보고 싶어요')
        expect(start).to_be_visible()
        expect(bar.get_by_role('link')).to_have_count(2)
        expect(page.locator('.detail-top' if width < 700 else '.contact-slip').get_by_role('button', name='찜하기')).to_be_visible()
        call = bar.get_by_role('link', name='전화 문의')
        self.assertAlmostEqual(start.bounding_box()['y'], call.bounding_box()['y'], delta=2)
        self.snap(page, f'listing-{width}')
        start.click()
        form = page.locator('#visit-form')
        expect(form).to_be_visible()
        expect(page.get_by_text('중개사 재확인 필요', exact=True)).to_be_visible()
        date = form.locator('.visit-chips').first.locator('label')
        expect(date).to_have_count(14)
        for i in range(3):
            date.nth(i).click()
        expect(date.nth(3).locator('input')).to_be_disabled()
        first = date.first.locator('input')
        first.focus()
        page.keyboard.press('Space')
        expect(first).not_to_be_checked()
        expect(date.nth(3).locator('input')).to_be_enabled()
        form.get_by_text('오후', exact=True).click()
        form.locator('select').select_option('3개월 안')
        form.get_by_label('전화번호').fill('01000000741')
        form.get_by_text('집 보기 약속 잡기를 위한', exact=False).click()
        self.snap(page, f'visit-{width}')
        form.get_by_role('button', name='보고 싶다고 남기기').click()
        expect(page.get_by_role('heading', name='남겨 주셔서 고마워요')).to_be_visible()
        sent = page.evaluate('window.submitted')
        self.assertEqual(sent['p_listing_id'], AD)
        self.assertEqual(len(sent['p_days']), 2)
        self.assertEqual(sent['p_times'], ['afternoon'])
        state.update(days=sent['p_days'], times=sent['p_times'])
        page.get_by_role('link', name='진행 상황 보기').click()
        expect(page.get_by_text('접수했어요')).to_be_visible()
        self.assertNotIn(TOKEN, page.url)
        page.get_by_role('button', name='날짜 다시 고르기').click()
        page.locator('#visit-status-content .visit-chips').first.locator('label').last.click()
        page.get_by_role('button', name='바꾼 날짜 남기기').click()
        expect(page.get_by_role('button', name='바꾼 날짜 남기기')).to_have_count(0)
        self.assertEqual(len(state['days']), 3)
        state.update(status='declined', reason='dates')
        page.reload()
        expect(page.get_by_text('그 날짜가 안 돼요')).to_be_visible()
        expect(page.locator(f'#visit-status-content a[href="listing.html?id={OWN}"]')).to_be_visible()
        self.snap(page, f'visit-declined-{width}')
        page.get_by_role('button', name='취소할게요').click()
        page.get_by_role('button', name='요청 취소하기').click()
        expect(page.get_by_text('취소했어요')).to_be_visible()
        state.update(status='confirmed', available=True, passed=True, agreed_day=state['days'][0], agreed_time='afternoon')
        page.reload()
        expect(page.get_by_text('보고 오셨어요?', exact=False)).to_be_visible()
        expect(page.get_by_role('link', name='조건 남기기')).to_have_attribute('href','seek.html?type=%EC%A0%84%EC%84%B8&place=%EC%82%BC%EC%A0%84%EB%8F%99&maxPrice=12300')

    def test_public_at_360(self): self.run_at(360, lambda c,p: self.visit(c,p,360))
    def test_public_at_390(self): self.run_at(390, lambda c,p: self.visit(c,p,390))
    def test_public_at_1280(self): self.run_at(1280, lambda c,p: self.visit(c,p,1280))

    def test_flag_off_missing_function_and_missing_listing(self):
        from playwright.sync_api import expect
        def exercise(context, page):
            flag: list[bool | None] = [False]
            self.fixture(context, {}, flag)
            listing = ORIGIN + '/jamsilsari/listing.html?id=' + AD
            for value in (False, None):
                flag[0] = value
                with page.expect_response('**/pf_visit_enabled'):
                    page.goto(listing)
                expect(page.locator('.detail-actions').get_by_role('button', name='찜하기')).to_be_visible()
                expect(page.get_by_role('link', name='이 집 보고 싶어요')).to_have_count(0)
                page.goto(ORIGIN + '/jamsilsari/visit.html?id=' + AD)
                expect(page.locator('#visit-unavailable')).to_be_visible()
            flag[0] = True
            page.goto(ORIGIN + '/jamsilsari/listing.html?id=missing')
            expect(page.get_by_text('거래가 끝났거나 내려간 매물입니다')).to_be_visible()
            expect(page.get_by_role('link', name='이 집 보고 싶어요')).to_have_count(0)
        self.run_at(390, exercise)

    def test_broker_confirm_and_decline_without_removal(self):
        from playwright.sync_api import expect
        def exercise(context, page):
            self.fixture(context, {}, [True])
            page.goto(ORIGIN + '/visit-admin-fixture.html')
            day = (datetime.now(ZoneInfo('Asia/Seoul')).date() + timedelta(days=1)).isoformat()
            page.evaluate('''async row => {
              const {mountAdminVisits}=await import('/js/adminVisits.mjs');
              window.calls=[];
              let visits=[row,{...row,id:'second',listing_number:'시험 2번'}];
              const load=mountAdminVisits(document.querySelector('[data-admin-visits]'),{async rpc(name,args){
                if(name==='pf_admin_list_visits') return visits;
                window.calls.push([name,args]);
                visits=visits.map(v => v.id===args.p_id?{...v,status:args.p_reason?'declined':'confirmed',reason:args.p_reason,agreed_day:args.p_day,agreed_time:args.p_time}:v);
              }});
              await load();
            }''', dict(id='first', listing_number='시험 1번', listing_id=AD, status='new', transaction_type='전세', amount=12300,
                       preferred_days=[day], preferred_times=['afternoon'], phone='01000000742', dong='삼전동', move_in='빨리', revision=0))
            page.get_by_role('article').first.get_by_role('button', name='오후').click()
            expect(page.get_by_text('날짜를 정했어요')).to_be_visible()
            page.get_by_role('button', name='어려워요').click()
            page.get_by_role('button', name='이미 거래됐어요').click()
            expect(page.get_by_role('link', name='매물 내리기')).to_have_attribute('href','#properties')
            self.assertEqual(page.evaluate('window.calls.map(([name,args])=>[name,args.p_reason])'),
                             [['pf_admin_update_visit', None], ['pf_admin_update_visit', 'traded']])
            self.snap(page, 'visit-admin-390')
        self.run_at(390, exercise)
