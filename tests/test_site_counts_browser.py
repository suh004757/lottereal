"""Isolated Chromium verification; all app and RPC traffic is intercepted."""
import json
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlsplit

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import admin_followup_rehearsal as fixture


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class SiteCountsBrowser(unittest.TestCase):
    def test_admin_panel(self):
        sdk = fixture.fixture_sdk()
        point = "if(name==='admin_set_channel_monthly'){"
        self.assertIn(point, sdk)
        sdk = sdk.replace(point, """if(name==='pf_admin_site_marks') {
          if(args.p_clear) window.marksCleared=true;
          return params.has('marks')&&!window.marksCleared?1:0;
        }
        if(name==='pf_admin_site_counts'){
          if(params.has('fail')) throw Error('synthetic unavailable');
          const empty=params.has('empty'), current=args.p_days===7?12:28, previous=3;
          return {events:empty?{}:{visit:{current,previous}},requests:empty?{}:{seek:{current:2,previous:1}},
            sources:empty?{}:{google:{visit:{current,previous}}},listings:empty?[]:[{listing_number:'시험동 80번',current,previous}],
            seek_sources:empty?{}:{villa:{current:2,previous:1}},goal:{applications:2,listings:1,viewings:0}};
        }\n""" + point)
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for width in (360, 390, 1280):
                with self.subTest(width=width):
                    page = browser.new_page(viewport={'width': width, 'height': 850})
                    page.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1');localStorage.setItem('lr_analytics_choice','allowed')")
                    errors, blocked = [], []
                    page.on('pageerror', lambda error: errors.append(str(error)))

                    def route_asset(route):
                        path = urlsplit(route.request.url).path
                        host = urlsplit(route.request.url).hostname
                        if host in ('fonts.googleapis.com', 'fonts.gstatic.com'):
                            return route.fulfill(body='')
                        if route.request.url.startswith(fixture.ORIGIN + '/') and path == '/js/vendor/supabase-2.45.4.min.js':
                            return route.fulfill(content_type='application/javascript', body=sdk)
                        return fixture.serve(route, PUBLIC, blocked)

                    page.route('**/*', route_asset)
                    page.goto(f'{fixture.ORIGIN}/admin/dashboard.html#pf-metrics')
                    panel = page.get_by_role('region', name='손님이 어디까지 왔나')
                    panel.get_by_text('시험동 80번').wait_for()
                    self.assertEqual(panel.locator('tbody tr').first.inner_text().split(), ['방문','12','3'])
                    self.assertIn('구글', panel.inner_text())
                    self.assertIn('빌라 시세', panel.inner_text())
                    self.assertIn('유효 신청 2 / 10건', panel.inner_text())
                    self.assertNotIn('%',panel.inner_text())
                    selected = panel.get_by_role('button',name='최근 28일')
                    selected.click()
                    panel.get_by_role('cell',name='28',exact=True).first.wait_for()
                    self.assertEqual(selected.get_attribute('aria-pressed'),'true')
                    page.mouse.move(0,0)
                    self.assertNotEqual(selected.evaluate("b => getComputedStyle(b).borderColor"),
                                        panel.get_by_role('button',name='최근 7일').evaluate("b => getComputedStyle(b).borderColor"))
                    self.assertTrue(panel.evaluate('p => [p,...p.querySelectorAll("table")].every(n => n.scrollWidth <= n.clientWidth+1 && n.getBoundingClientRect().right <= innerWidth)'))
                    self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                    page.get_by_text('이번 달 광고비',exact=True).wait_for()
                    if output := os.environ.get('SITE_COUNTS_CAPTURE_DIR'):
                        panel.get_by_role('heading',name='손님이 어디까지 왔나').evaluate("h => h.scrollIntoView({block:'start'})")
                        page.screenshot(path=str(Path(output) / f'site-counts-{width}.png'))
                        panel.get_by_role('heading',name='90일 목표 (2027-03-28까지)').evaluate("h => h.scrollIntoView({block:'center'})")
                        page.screenshot(path=str(Path(output) / f'site-counts-{width}-goals.png'))
                    for mode, text in [('empty','아직 이 기간에 집계된 숫자가 없습니다.'),('fail','숫자를 불러오지 못했습니다.')]:
                        page.goto(f'{fixture.ORIGIN}/admin/dashboard.html?{mode}=1#pf-metrics')
                        panel.get_by_text(text, exact=False).wait_for()
                        page.get_by_text('이번 달 광고비',exact=True).wait_for()
                    page.goto(f'{fixture.ORIGIN}/admin/dashboard.html?marks=1#dashboard')
                    page.locator('[data-admin-today-tidy] > summary').click()
                    page.get_by_text('어제 방문자 구분값 지우기 1건').wait_for()
                    page.goto(f'{fixture.ORIGIN}/admin/dashboard.html?marks=1#pf-metrics')
                    page.reload()
                    panel.get_by_role('button',name='어제 구분값 지우기').click()
                    panel.get_by_text('어제 구분값을 지웠습니다.').wait_for()
                    self.assertEqual(errors, [])
                    self.assertFalse(any('pf_count_event' in url for url in blocked))
                    page.close()

    def test_public_network(self):
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for gate in ('undecided','required-only','admin','dnt','allowed','allow-click'):
                with self.subTest(gate=gate):
                    page = browser.new_page()
                    calls, blocked = [], []
                    if gate not in ('undecided','allow-click'):
                        choice = 'required-only' if gate == 'required-only' else 'allowed'
                        page.add_init_script(f"localStorage.setItem('lr_analytics_choice',{json.dumps(choice)})")
                    if gate == 'admin':
                        page.add_init_script("localStorage.setItem('sb-admin-fixture-auth-token','presence-only')")
                    if gate == 'dnt':
                        page.add_init_script("Object.defineProperty(navigator,'doNotTrack',{value:'1'})")

                    def route_asset(route):
                        req = route.request
                        if req.url == f'{fixture.ORIGIN}/rest/v1/rpc/pf_count_event':
                            calls.append((req.post_data_json, req.headers.get('referer')))
                            return route.fulfill(status=204)
                        if req.url == f'{fixture.ORIGIN}/js/config/appConfig.js':
                            return route.fulfill(content_type='application/javascript',body="export const APP_CONFIG={SUPABASE_URL:location.origin,SUPABASE_KEY:'inert-fixture'};")
                        if not req.url.startswith(fixture.ORIGIN + '/'):
                            return route.abort()
                        return fixture.serve(route,PUBLIC,blocked)

                    page.route('**/*',route_asset)
                    page.goto(f'{fixture.ORIGIN}/villas/jamsil-dong.html?from=naver&sample=NotSent#NotSent')
                    if gate == 'allow-click':
                        notice = page.locator('[data-analytics-notice]')
                        self.assertIn('선택 전에도 방문자 수는 세며',notice.inner_text())
                        page.get_by_role('button',name='방문 분석 허용').click()
                    page.wait_for_load_state('networkidle')
                    self.assertEqual(calls,[({'p_event':'price','p_listing':None,'p_source':'naver'},None)] if gate in ('undecided','allowed','allow-click') else [])
                    page.close()


    def test_report_public_network(self):
        slug = '2027-01-02-samjeon-moatown-status-check'
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for gate in ('undecided','required-only','admin','dnt','allowed','opt-out','robot','rpc-failure'):
                with self.subTest(gate=gate):
                    page = browser.new_page(viewport={'width':390,'height':850})
                    calls, blocked, errors = [], [], []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    page.add_init_script("document.addEventListener('click', e => {if (e.target.closest('a[href]')) e.preventDefault()})")
                    if gate != 'robot':
                        page.add_init_script("Object.defineProperty(navigator,'webdriver',{value:false})")
                    if gate in ('allowed','required-only'):
                        page.add_init_script(f"localStorage.setItem('lr_analytics_choice','{gate}')")
                    if gate == 'allowed':
                        page.clock.install()
                    if gate == 'admin':
                        page.add_init_script("localStorage.setItem('sb-admin-fixture-auth-token','presence-only')")
                    if gate == 'dnt':
                        page.add_init_script("Object.defineProperty(navigator,'doNotTrack',{value:'1'})")

                    def route_asset(route):
                        req = route.request
                        if req.url == f'{fixture.ORIGIN}/rest/v1/rpc/pf_count_event':
                            calls.append((req.post_data_json,req.headers.get('referer'),req.headers.get('cookie')))
                            return route.fulfill(status=503 if gate == 'rpc-failure' else 204)
                        if req.url == f'{fixture.ORIGIN}/js/config/appConfig.js':
                            return route.fulfill(content_type='application/javascript',body="export const APP_CONFIG={SUPABASE_URL:location.origin,SUPABASE_KEY:'inert-fixture'};")
                        if not req.url.startswith(fixture.ORIGIN + '/'):
                            return route.abort()
                        return fixture.serve(route,PUBLIC,blocked)

                    page.route('**/*',route_asset)
                    page.goto(f'{fixture.ORIGIN}/reports/{slug}.html?query=not-sent#not-sent')
                    if gate in ('undecided','opt-out'):
                        notice = page.locator('[data-analytics-notice]')
                        self.assertIn('횟수는 선택 전에도 셉니다', notice.inner_text())
                        self.assertTrue(page.evaluate("""() => {
                          const n=document.querySelector('[data-analytics-notice]').getBoundingClientRect();
                          const a=document.querySelector('.lr-mobile-actionbar').getBoundingClientRect();
                          return n.bottom <= a.top && document.documentElement.scrollWidth <= innerWidth;
                        }"""))
                    if gate == 'opt-out':
                        page.wait_for_load_state('networkidle')
                        page.get_by_role('button',name='필수 기능만').click()
                    page.locator('.lr-report-intent-actions a[href*="#listings"]').evaluate('a => a.click()')
                    page.locator('.lr-report-intent-actions a[href^="tel:"]').evaluate('a => a.click()')
                    page.wait_for_load_state('networkidle')
                    expected = (['report_open','report_action'] if gate in ('undecided','allowed','rpc-failure')
                                else ['report_open'] if gate == 'opt-out' else [])
                    if gate == 'allowed':
                        with page.expect_response('**/rpc/pf_count_event'):
                            page.locator('.lr-report-body :is(h2,h3,h4,h5,h6)').last.evaluate('h => h.scrollIntoView({block:"center",behavior:"instant"})')
                            page.wait_for_timeout(250)
                            page.clock.fast_forward(300_000)
                        page.wait_for_load_state('networkidle')
                        expected.append('report_read')
                    self.assertEqual(calls,[({'p_event':event,'p_listing':slug,'p_source':None},None,None) for event in expected])
                    self.assertEqual(errors,[])
                    self.assertFalse(any('increment_report_view_count' in url for url in blocked))
                    page.close()


if __name__ == '__main__':
    unittest.main()
