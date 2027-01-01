import json
import os
import unittest
from threading import Thread
from functools import partial
from http.server import ThreadingHTTPServer

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright
from pathlib import Path


@unittest.skipUnless(sync_playwright and (os.environ.get('LOTTEREAL_E2E_CHROME') or Path(CHROME).is_file()), 'Chromium required')
class JointBrowserTests(unittest.TestCase):
    def test_joint_listing_flow_at_both_widths(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC))) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
                    for width in (390, 1280):
                        with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                            self.exercise(ctx, f'http://127.0.0.1:{server.server_port}', width)
                    browser.close()
            finally:
                server.shutdown()
                thread.join()

    def exercise(self, ctx, base, width):
        from playwright.sync_api import expect

        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else route.abort())
        setup = '''
        const admin = {id:'00000000-0000-4000-8000-000000000048',app_metadata:{role:'admin'}};
        const rows = [];
        globalThis.jointWrites = [];
        const auth = {getUser: async () => ({data:{user:admin}}), getSession: async () => ({data:{session:{user:admin}}}), refreshSession: async () => ({data:{session:{user:admin}}})};
        const query = () => new Proxy({}, {get(_, key) {
          if (key === 'then') return resolve => resolve({data:[], count:0});
          return () => query();
        }});
        const client = {auth, from:query, rpc(name, args) {
          return name === 'admin_list_property_listings' ? query() : this.answer(name, args);
        }, async answer(name, args) {
          if (name === 'pf_admin_joint_list') return {data:structuredClone(rows)};
          if (name === 'pf_admin_joint_save') {
            const row = rows.find(r => r.id === args.p_id);
            if (row) {
              Object.assign(row, args.p_values);
              row.needs_review = Boolean(row.listing_id && row.consent !== 'allowed');
            } else rows.push({id:crypto.randomUUID(), ...args.p_values});
          }
          if (name === 'pf_admin_joint_offices') return {data:{offices:globalThis.joinedOffices ?? [], shares:(globalThis.jointShares ??= [])}};
          if (name === 'pf_admin_joint_share') globalThis.jointShares = args.p_on ? [{joint_id:args.p_id, office_id:args.p_office, office_name:'합성 중개사무소', answer:null, last_seen:null}] : [];
          if (name === 'pf_admin_joint_set_hidden') rows.find(r => r.id === args.p_id).hidden_at = args.p_hidden ? '2026-01-01' : null;
          if (name === 'pf_admin_joint_create_listing') {
            jointWrites.push(args);
            rows.find(r => r.id === args.p_id).listing_id = args.p_listing.id;
            return {data:args.p_listing.id};
          }
          return {data:[], count:0};
        }};
        export const getSupabaseClient = () => client;
        export const resetSupabaseClient = () => {};
        '''
        ctx.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(body=setup, content_type='text/javascript'))
        ctx.route('**/js/services/authService.js', lambda r: r.fulfill(content_type='text/javascript', body='''
          const admin = {id:'00000000-0000-4000-8000-000000000048',app_metadata:{role:'admin'}};
          export const getCurrentSessionUser = async () => admin;
          export const refreshAdminSession = async () => ({user:admin});
          export const signOutAdmin = async () => {};
        '''))
        page = ctx.new_page()
        page_errors = []
        page.on('pageerror', lambda error: page_errors.append(str(error)))
        page.goto(base + '/admin/dashboard.html')

        page.locator('.shared-admin-nav__tabs').wait_for()
        page.keyboard.press('Escape')
        page.locator('.shared-admin-nav__area[data-area="properties"]').click()
        section = page.locator('#properties-section')
        ledger = section.locator('[data-admin-joint-ledger]')
        tab = section.get_by_role('tab', name='공동중개')
        expect(tab).to_have_text('공동중개 0')
        expect(ledger).to_be_hidden()
        # The one 매물 올리기 button also leads here.
        page.locator('.shared-admin-nav__add').click()
        section.get_by_role('button', name='다른 부동산에서 받은 매물이에요').click()
        expect(tab).to_have_attribute('aria-selected', 'true')
        expect(ledger).to_be_visible()
        form = section.get_by_role('form', name='받은 매물 기록하기')
        expect(form.get_by_text('집주인 이름, 전화번호, 상세 주소는 적지 마세요.')).to_be_visible()
        expect(form.locator('[name=sale_price]')).to_be_visible()
        expect(form.locator('[name=deposit]')).to_be_hidden()
        expect(form.locator('[name=monthly_rent]')).to_be_hidden()
        form.locator('[name=transaction_type]').select_option('monthly')
        expect(form.locator('[name=sale_price]')).to_be_hidden()
        expect(form.locator('[name=deposit]')).to_be_visible()
        expect(form.locator('[name=monthly_rent]')).to_be_visible()
        form.locator('[name=transaction_type]').select_option('sale')
        for name, value in {'neighborhood':'서울 송파구 시험동','name':'합성 시험 단지','sale_price':'90000','source_office':'합성 중개사무소','received_on':'2026-01-01'}.items():
            form.locator(f'[name={name}]').fill(value)
        form.get_by_role('button', name='저장').click()
        card = section.locator('.joint-ledger__card')
        publish = card.get_by_role('button', name='손님에게 보낼 화면 만들기')
        expect(tab).to_have_text('공동중개 1')
        expect(publish).to_have_count(0)
        section.get_by_role('tab', name='잠실살이').click()
        expect(ledger).to_be_hidden()
        search = section.locator('#listingSearch')
        search.fill('없는 매물')
        expect(card).to_have_count(0)
        search.fill('시험 단지')
        expect(card).to_be_visible()
        expect(section.get_by_text('모든 매물에서 1건 찾았습니다.')).to_be_visible()
        search.fill('')
        expect(ledger).to_be_hidden()
        tab.click()
        expect(card).to_be_visible()
        card.get_by_text('내용 수정').click()
        edit = card.get_by_role('form')
        edit.locator('[name=status]').select_option('available')
        edit.locator('[name=consent]').select_option('allowed')
        edit.get_by_role('button', name='저장').click()
        expect(section.get_by_text('공개를 허락받은 날짜와 방법을 적어 주세요.')).to_be_visible()
        edit.locator('[name=consent_on]').fill('2026-01-01')
        edit.locator('[name=consent_method]').select_option('text')
        edit.get_by_role('button', name='저장').click()
        expect(publish).to_be_enabled()
        if captures := os.environ.get('LOTTEREAL_ALERT_CAPTURES'):
            page.screenshot(path=f'{captures}/joint-{width}.png', full_page=True)
        expect(card.get_by_text('가입한 사무소와 함께 보기')).to_have_count(0)
        page.evaluate("globalThis.joinedOffices = [{id:'00000000-0000-4000-8000-0000000000a9',name:'합성 중개사무소'}]")
        status = section.locator('[name=joint_status]')
        card.get_by_role('button', name='숨기기').click()
        expect(card).to_have_count(0)
        status.select_option('hidden')
        card.get_by_role('button', name='복원').click()
        expect(card).to_have_count(0)
        status.select_option('available')
        card.get_by_text('가입한 사무소와 함께 보기').click()
        expect(card.get_by_label('이 매물을 준 사무소')).to_have_value('00000000-0000-4000-8000-0000000000a9')
        card.get_by_role('button', name='이 매물 함께 보기').click()
        expect(section.get_by_text('합성 중개사무소에 보냈습니다.', exact=False)).to_be_visible()
        card.get_by_text('가입한 사무소와 함께 보기 (1곳)').click()
        expect(card.get_by_text('그 사무소의 확인을 기다립니다', exact=False)).to_be_visible()
        if captures := os.environ.get('OFFICE_CAPTURES'):
            page.screenshot(path=f'{captures}/joint-share-{width}.png', full_page=True)
        card.get_by_role('button', name='그만 보여 주기').click()
        expect(card.get_by_text('(1곳)', exact=False)).to_have_count(0)
        publish.click()
        editor = page.locator('#unifiedListingForm')
        expect(editor).to_be_visible()
        self.assertEqual(editor.locator('[data-joint-editor-note]').evaluate('(note) => getComputedStyle(note).gridColumn'), '1 / -1')
        self.assertEqual(page.evaluate('jointWrites.length'), 0)
        expect(editor.locator('[name=title]')).to_have_value('합성 시험 단지')
        expect(editor.locator('[name=price]')).to_have_value('90000')
        expect(editor.locator('[name=address]')).to_have_value('서울 송파구 시험동')
        expect(editor.locator('#propertyImages')).to_be_disabled()
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        editor.get_by_role('button', name='5. 확인').click()
        editor.get_by_role('button', name='매물 저장').click()
        expect(page.get_by_text('저장했습니다. 링크를 받은 손님만 볼 수 있습니다.',exact=False)).to_be_visible()
        payload = page.evaluate('jointWrites')
        self.assertEqual(len(payload), 1)
        self.assertEqual(payload[0]['p_listing']['title'], '합성 시험 단지')
        self.assertFalse({'source_office', 'memo', 'source_phone'} & payload[0]['p_listing'].keys())
        editor.get_by_role('button', name='목록으로').click()
        card.get_by_text('내용 수정').click()
        edit.locator('[name=consent]').select_option('denied')
        edit.get_by_role('button', name='저장').click()
        expect(card.get_by_text('공개 허락 재확인 필요')).to_be_visible()
        page.evaluate("location.hash = 'dashboard'")
        task = page.locator('[data-admin-today] li').filter(has_text='공개 허락을 다시 확인할 공동중개 매물')
        expect(task).to_be_visible()
        task.get_by_role('link', name='확인하기').click()
        expect(status).to_have_value('review')
        expect(card.get_by_text('공개 허락 재확인 필요')).to_be_visible()
        self.assertEqual(page_errors, [])
