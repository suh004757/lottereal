import json
import os
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

ROW = {'transaction_type': '전세', 'places': ['잠실엘스', '잠실동'], 'budget_manwon': 120000, 'monthly_rent_manwon': None,
       'rooms': '3개', 'move_in': '3개월 안', 'needs': ['주차']}
FONTS = ('https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')


@unittest.skipUnless(sync_playwright and (os.environ.get('LOTTEREAL_E2E_CHROME') or Path(CHROME).is_file()), 'Chromium required')
class SeekBrowserTests(unittest.TestCase):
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
        sent = []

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
            elif url.endswith('/pf_submit_seek') and r.request.method == 'POST':
                sent.append(json.loads(r.request.post_data))
                body = None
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
        self.assertEqual(sent[0]['p_places'], ['잠실엘스', '잠실동'])
        self.assertEqual(sent[0]['p_phone'], '01000000000')
        self.assertEqual(sent[0]['p_publication_version'], 'seek-public-2026-12-27')
        self.assertEqual(errors, [])

    def admin(self, ctx, base, width):
        from playwright.sync_api import expect
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((base + '/',) + FONTS) else r.abort())
        row = {**ROW, 'id': '00000000-0000-4000-8000-000000000049', 'phone': '01000000000', 'name': '시험', 'status': 'new',
               'created_at': '2026-12-27T01:00:00Z', 'publication_consent_version': 'v', 'approved_at': None, 'removed_at': None}
        private = {**row, 'id': '00000000-0000-4000-8000-000000000050', 'publication_consent_version': None, 'name': None}
        admin = "{id:'00000000-0000-4000-8000-000000000048',app_metadata:{role:'admin'}}"
        ctx.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
        const admin = {admin}, rows = {json.dumps([row, private])};
        globalThis.seekActions = [];
        const auth = {{getUser: async () => ({{data:{{user:admin}}}}), getSession: async () => ({{data:{{session:{{user:admin}}}}}}), refreshSession: async () => ({{data:{{session:{{user:admin}}}}}})}};
        const query = () => new Proxy({{}}, {{get(_, key) {{ return key === 'then' ? resolve => resolve({{data:[], count:0}}) : () => query(); }}}});
        const client = {{auth, from:query, async rpc(name, args) {{
          if (name === 'pf_admin_list_seeks') return {{data:structuredClone(rows)}};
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
        cards = section.locator('.joint-ledger__card')
        expect(cards).to_have_count(2)
        expect(cards.nth(1).get_by_role('button')).to_have_count(0)
        self.snap(page, f'seek-admin-{width}')
        cards.first.get_by_role('button', name='사이트에 올리기').click()
        expect(cards.first.get_by_text('사이트에 보이는 중')).to_be_visible()
        cards.first.get_by_role('button', name='내리기').click()
        expect(cards.first.get_by_text('내림', exact=True)).to_be_visible()
        expect(cards.first.get_by_role('button')).to_have_count(0)
        cards.nth(1).get_by_label('진행 상태').select_option('contacted')
        page.wait_for_function("seekActions.join() === 'publish,remove,contacted'")
        self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
