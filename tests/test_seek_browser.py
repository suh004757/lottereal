import json
import os
import time
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

ROW = {'transaction_type': '전세', 'places': ['잠실엘스', '잠실동'], 'budget_manwon': 120000, 'monthly_rent_manwon': None,
       'rooms': '3개', 'move_in': '3개월 안', 'needs': ['주차']}
FONTS = ('https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')


class DelayedCatalogHandler(QuietHandler):
    def do_GET(self):
        if self.path.endswith('/jamsilsari/data/complexes.json'):
            time.sleep(0.8)
        super().do_GET()


@unittest.skipUnless(sync_playwright and (os.environ.get('LOTTEREAL_E2E_CHROME') or Path(CHROME).is_file()), 'Chromium required')
class SeekBrowserTests(unittest.TestCase):
    def test_submit_stays_inert_during_delayed_catalog_and_failed_script(self):
        from playwright.sync_api import expect
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(DelayedCatalogHandler, directory=str(PUBLIC))) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
                    base = f'http://127.0.0.1:{server.server_port}'

                    def api(route):
                        if route.request.url.startswith(base + '/') or route.request.url.startswith(FONTS):
                            return route.continue_()
                        if route.request.url.endswith('/pf_seek_enabled'):
                            return route.fulfill(json=True, headers={'access-control-allow-origin': '*'})
                        if route.request.url.endswith('/pf_request_status_enabled'):
                            return route.fulfill(json=False, headers={'access-control-allow-origin': '*'})
                        return route.abort()

                    context = browser.new_context()
                    context.route('**/*', api)
                    page = context.new_page()
                    page.goto(base + '/jamsilsari/seek.html', wait_until='domcontentloaded')
                    submit = page.get_by_role('button', name='조건 보내기')
                    self.assertTrue(submit.is_disabled())
                    submit.wait_for(state='visible')
                    expect(submit).to_be_enabled(timeout=8000)
                    context.close()

                    context = browser.new_context()
                    methods = []
                    context.on('request', lambda request: methods.append((request.method, request.url)))
                    context.route('**/*', api)
                    context.route('**/jamsilsari/js/page.mjs', lambda route: route.fulfill(status=500, body='failed fixture'))
                    page = context.new_page()
                    page.goto(base + '/jamsilsari/seek.html')
                    submit = page.locator('#seek-form button[type=submit]')
                    self.assertTrue(submit.is_disabled())
                    submit.evaluate('node => node.click()')
                    page.wait_for_timeout(100)
                    self.assertEqual([item for item in methods if item[0] == 'POST'], [])
                    self.assertTrue(page.url.endswith('/jamsilsari/seek.html'))
                    context.close()
                    browser.close()
            finally:
                server.shutdown()
                thread.join()

    def test_visitor_and_admin_flow(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC))) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
                    base = f'http://127.0.0.1:{server.server_port}'
                    for width in (360, 390, 1280):
                        for flow in (self.visitor, self.admin):
                            with self.subTest(width=width, flow=flow.__name__), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                                flow(ctx, base, width)
                        if width in (390, 1280):
                            with self.subTest(width=width, flow='matching'), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                                self.admin(ctx, base, width, matching=True)
                    browser.close()
            finally:
                server.shutdown()
                thread.join()

    def snap(self, page, name):
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), name)
        if captures := os.environ.get('LOTTEREAL_ALERT_CAPTURES'):
            page.screenshot(path=f'{captures}/{name}.png', full_page=True)

    def visitor(self, ctx, base, width):
        from playwright.sync_api import expect
        sent, with_status = [], width in (390, 1280)

        def route(r):
            url = r.request.url
            if url.startswith(base + '/') or url.startswith(FONTS):
                return r.continue_()
            if '/rest/v1/' not in url:
                return r.abort()
            headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
            body = []
            if url.endswith('/pf_seek_enabled'):
                body = True
            elif url.endswith('/pf_request_status_enabled'):
                body = with_status
            elif url.endswith('/pf_submit_seek_with_status' if with_status else '/pf_submit_seek') and r.request.method == 'POST':
                sent.append(json.loads(r.request.post_data))
                body = {'token': 'a' * 64} if with_status else None
            elif url.endswith('/pf_public_seeks'):
                body = [{**ROW, 'id': f'00000000-0000-4000-8000-00000000000{n}'} for n in range(3)]
            r.fulfill(status=200, headers=headers, content_type='application/json', body=json.dumps(body))
        ctx.route('**/*', route)
        page = ctx.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base + '/jamsilsari/index.html')
        expect(page.get_by_role('heading', name='이런 집을 구하고 있어요')).to_be_visible()
        expect(page.get_by_role('link', name='맞는 집이 있어요')).to_have_count(3)
        towns = page.locator('.site-head').get_by_role('link', name='단지 시세')
        expect(towns).to_be_visible() if width > 640 else expect(towns).to_be_hidden()
        self.snap(page, f'seek-home-{width}')
        page.locator('.lake-hero').get_by_role('link', name='원하는 조건 남기기').click()
        form = page.locator('#seek-form')
        expect(form).to_be_visible()
        self.assertFalse(form.locator('[name=publish_preview]').is_checked())
        self.assertFalse(form.locator('[name=privacy_consent]').is_checked())
        form.get_by_role('button', name='조건 보내기').click()
        self.assertEqual(sent, [])
        for name in ('잠실엘스', '리센츠', '잠실동'):
            form.locator(f'#seek-places input[value="{name}"]').click()
        expect(form.locator('#seek-places input[value="파크리오"]')).to_be_disabled()
        form.locator('#seek-places input[value="리센츠"]').click()
        expect(form.locator('#seek-places input[value="파크리오"]')).to_be_enabled()
        form.locator('[name=budget_manwon]').fill('120000')
        form.locator('[name=phone]').fill('010-0000-0000')
        form.locator('[name=publish_preview]').check()
        expect(form.locator('#seek-preview')).to_contain_text('12억 이하')
        form.locator('[name=privacy_consent]').check()
        self.snap(page, f'seek-form-{width}')
        form.get_by_role('button', name='조건 보내기').click()
        expect(page.get_by_role('heading', name='조건을 받았습니다')).to_be_visible()
        self.assertEqual(len(sent), 1)
        progress = page.get_by_role('link', name='진행 상황 보기')
        if with_status:
            expect(progress).to_have_attribute('href', base + '/jamsilsari/status.html#' + 'a' * 64)
            self.snap(page, f'seek-receipt-{width}')
        else:
            expect(progress).to_have_count(0)
        self.assertEqual(sent[0]['p_places'], ['잠실엘스', '잠실동'])
        self.assertEqual(sent[0]['p_phone'], '01000000000')
        self.assertEqual(sent[0]['p_publication_version'], 'seek-public-2026-12-27')
        self.assertEqual(errors, [])

    def admin(self, ctx, base, width, matching=False):
        from playwright.sync_api import expect
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((base + '/',) + FONTS) else r.abort())
        row = {**ROW, 'id': '00000000-0000-4000-8000-000000000049', 'phone': '01000000000', 'name': '시험', 'status': 'new',
               'created_at': '2026-12-27T01:00:00Z', 'publication_consent_version': 'v', 'approved_at': None, 'removed_at': None}
        private = {**row, 'id': '00000000-0000-4000-8000-000000000050', 'publication_consent_version': None, 'name': None}
        listing = {'id': '00000000-0000-4000-8000-000000000053', 'title': '시험 매물: 채광 좋은 집',
                   'property_type': '전세', 'price': 120000, 'address': '서울 송파구 올림픽로 99 (잠실동)'}
        near = {**listing, 'id': '00000000-0000-4000-8000-000000000054', 'price': 132000, 'title': '시험 매물: 조금 높은 가격'}
        inventory = [listing, near] if matching else []
        rows = [row, {**private, 'places': ['방이동']}] if matching else [row, private]
        requests = [{'id': '00000000-0000-4000-8000-000000000055', 'transaction_type': '전세',
                     'address_text': '잠실동 101동 902호', 'district': '잠실동', 'property_type': '아파트',
                     'deposit_manwon': 110000}] if matching else []
        admin = "{id:'00000000-0000-4000-8000-000000000048',app_metadata:{role:'admin'}}"
        ctx.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
        const admin = {admin}, rows = {json.dumps(rows)}, inventory = {json.dumps(inventory)};
        const requests = {json.dumps(requests)}, states = [];
        globalThis.seekActions = [];
        const auth = {{getUser: async () => ({{data:{{user:admin}}}}), getSession: async () => ({{data:{{session:{{user:admin}}}}}}), refreshSession: async () => ({{data:{{session:{{user:admin}}}}}})}};
        const query = (data = []) => new Proxy({{}}, {{get(_, key) {{
          if (key === 'then') return resolve => resolve({{data:structuredClone(data), count:data.length}});
          if (key === 'select') return columns => query(data.map(row => Object.fromEntries(columns.split(',').map(column => [column,row[column]]))));
          return () => query(data);
        }}}});
        const client = {{auth, from:() => query(), rpc(name, args) {{
          if (name === 'pf_admin_list_seeks') return query(rows.filter(r => (!args.p_status || r.status === args.p_status) && (!args.p_id || r.id === args.p_id)).slice(args.p_offset,args.p_offset+50));
          if (name === 'pf_admin_match_intro_page') {{
            if (!requests.length) return {{error:{{code:'PGRST202'}}}};
            const data = args.p_kind === 'requests' ? requests : states;
            return {{data:structuredClone(data.slice(args.p_offset,args.p_offset+50))}};
          }}
          if (name === 'pf_admin_match_intro_action') {{
            const index = states.findIndex(s => s.seek_id === args.p_seek_id && s.source === args.p_source && s.target_id === args.p_target_id);
            let state = states[index];
            if ((state?.revision ?? 0) !== args.p_revision) return {{error:{{code:'40001'}}}};
            const stamp = new Date().toISOString();
            if (['introduce','skip','later'].includes(args.p_action)) {{
              state = {{seek_id:args.p_seek_id,source:args.p_source,target_id:args.p_target_id,price_key:args.p_price_key,
                decision:args.p_action,decided_at:stamp,revision:args.p_revision+1,owner_confirmed_at:null,outcome:null,reason:null}};
            }} else {{
              state.revision++;
              if (args.p_action === 'confirm_owner') state.owner_confirmed_at = stamp;
              else {{ state.outcome = args.p_action; state.reason = args.p_reason; }}
            }}
            if (index < 0) states.push(state); else states[index] = state;
            return {{data:structuredClone(state)}};
          }}
          if (name === 'admin_list_property_listings') return query(inventory);
          if (name === 'admin_list_listing_verifications') return query([{{listing_id:args.listing_id,tier:'site_visit',legal_display:{{rooms:3,move_in:'즉시'}}}}]);
          if (name === 'pf_admin_update_seek') {{
            seekActions.push(args.p_action);
            const row = rows.find(r => r.id === args.p_id);
            if (args.p_action === 'publish') row.approved_at = new Date().toISOString();
            else if (args.p_action === 'remove') row.removed_at = new Date().toISOString();
            else row.status = args.p_action;
          }}
          return {{data:[], count:0}};
        }}}};
        export const getSupabaseClient = () => client;
        export const resetSupabaseClient = () => {{}};
        '''))
        ctx.route('**/js/services/authService.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
        const admin = {admin};
        export const getCurrentSessionUser = async () => admin;
        export const refreshAdminSession = async () => ({{user:admin}});
        export const signOutAdmin = async () => {{}};
        '''))
        page = ctx.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda dialog: dialog.accept())
        page.goto(base + '/admin/dashboard.html#seek-requests')
        page.keyboard.press('Escape')
        section = page.locator('#seek-requests-section')
        titles = section.get_by_role('table',name='집 구하는 손님',exact=True).locator('tbody').get_by_role('button')
        expect(titles).to_have_count(2)
        titles.first.click()
        detail = section.get_by_role('table',name='집 구하는 손님 내용')
        expect(detail).to_be_visible()
        if matching:
            self.exercise_matching(page, section, base, width)
            self.assertEqual(errors, [])
            return
        self.snap(page, f'seek-admin-{width}')
        section.get_by_role('button', name='사이트에 올리기').click()
        expect(detail.get_by_text('사이트에 보이는 중')).to_be_visible()
        section.get_by_role('button', name='내리기').click()
        expect(detail.get_by_text('내림', exact=True)).to_be_visible()
        expect(section.get_by_role('button', name='사이트에 올리기')).to_have_count(0)
        section.get_by_role('button',name='다음 글').click()
        expect(detail.get_by_text('공개 원하지 않음')).to_be_visible()
        section.get_by_label('진행 상태').select_option('contacted')
        page.wait_for_function("seekActions.join() === 'publish,remove,contacted'")
        page.evaluate("location.hash = 'match-intros'")
        expect(page.get_by_text('소개 기능을 아직 열지 않았습니다.')).to_be_visible()
        self.assertEqual(errors, [])

    def exercise_matching(self, page, section, base, width):
        from playwright.sync_api import expect
        matches = section.get_by_role('button', name='맞는 매물 1건')
        matches.click()
        expect(section.get_by_text('시험 매물: 채광 좋은 집')).to_be_visible()
        expect(section.get_by_text('방 3개 맞음', exact=False)).to_be_visible()

        section.get_by_role('button', name='확인해 볼 매물 1건').click()
        expect(section.get_by_text('시험 매물: 조금 높은 가격')).to_be_visible()
        self.assertGreaterEqual(matches.bounding_box()['height'], 44)
        section.get_by_text('시험 매물: 조금 높은 가격').scroll_into_view_if_needed()
        self.snap(page, f'seek-match-requests-{width}')
        section.get_by_role('button',name='다음 글').click()
        expect(section.get_by_text('맞는 매물 없음')).to_be_visible()

        page.evaluate("location.hash = 'dashboard'")
        task = page.locator('[data-admin-today] li').filter(has_text='맞는 매물이 있는 손님')
        expect(task.get_by_role('status')).to_have_text('1건')
        self.snap(page, f'seek-match-today-{width}')
        task.get_by_role('link', name='확인하기').click()
        intro = page.locator('#match-intros-section')
        expect(intro.get_by_role('heading', name='소개 후보 2건')).to_be_visible()
        expect(intro.get_by_role('heading', name='확인해 볼 매물 1건')).to_be_visible()
        near_group = intro.locator('.match-intro__group').filter(has=page.get_by_role('heading', name='확인해 볼 매물 1건'))
        expect(near_group.get_by_role('button', name='소개하기')).to_be_visible()
        self.snap(page, f'match-intro-candidates-{width}')
        request = intro.locator('li.match-intro__card').filter(has_text='집 내놓기 요청')
        request.get_by_role('button',name='소개하기').click()
        expect(request.get_by_text('집주인에게 먼저 전화하세요')).to_be_visible()
        expect(intro.locator('textarea')).to_have_count(0)
        expect(request.get_by_role('button',name='확인하고 문구 열기')).to_be_disabled()
        self.snap(page, f'match-intro-owner-{width}')
        request.get_by_role('checkbox').check()
        request.get_by_role('button',name='확인하고 문구 열기').click()
        text = request.get_by_role('textbox',name='손님에게 보낼 문구')
        expect(text).to_be_visible()
        self.assertNotIn('902호', text.input_value())
        text.fill('직원이 고친 시험 문구')
        request.get_by_role('button',name='손님 연락 수단 보기').click()
        expect(request.get_by_role('link',name='전화하기')).to_have_attribute('href','tel:01000000000')
        href = request.get_by_role('link',name='문자 앱 열기').get_attribute('href')
        from urllib.parse import unquote
        self.assertIn('직원이 고친 시험 문구', unquote(href))
        self.snap(page, f'match-intro-message-{width}')
        request.get_by_role('button',name='소개함').click()
        request.get_by_role('button',name='집 보러 감').click()
        request.get_by_label('안 맞는 이유').select_option('timing')
        request.get_by_role('button',name='안 맞음').click()
        expect(request).to_have_count(0)
        intro.locator('.match-intro__group').first.get_by_role('button',name='이번엔 안 함').click()
        expect(intro.get_by_role('heading',name='소개 후보 0건')).to_be_visible()
        page.evaluate("location.hash = 'dashboard'")
        expect(task).to_be_hidden()

        page.goto(base + '/admin/dashboard.html#properties')
        page.get_by_role('tab', name='확인할 때 됐어요').click()
        card = page.locator('[data-admin-listings] > li').filter(has_text='시험 매물: 채광 좋은 집')
        card.get_by_text('더보기', exact=True).click()
        show = card.get_by_role('button', name='맞는 손님 보기')
        show.click()
        expect(card.get_by_text('맞는 손님 1명')).to_be_visible()
        phone = card.get_by_role('link', name='01000000000')
        expect(phone).to_have_attribute('href', 'tel:01000000000')
        self.assertGreaterEqual(phone.bounding_box()['height'], 44)
        self.assertGreaterEqual(show.bounding_box()['height'], 44)
        card.get_by_role('button', name='연락함으로 바꾸기').scroll_into_view_if_needed()
        self.snap(page, f'seek-match-listings-{width}')
        card.get_by_role('button', name='연락함으로 바꾸기').click()
        expect(card.get_by_text('진행 상태: 연락함')).to_be_visible()
        page.wait_for_function("seekActions.join() === 'contacted'")



if __name__ == '__main__':
    unittest.main()
