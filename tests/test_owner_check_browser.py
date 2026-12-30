import os
import re
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

# Matches the full JSON object asserted by verify-052-owner-check.sql.
READ = dict(title='합성 매매', transaction_type='매매', amount=120000, monthly=None,
            answer=None, suggested_amount=None, suggested_monthly=None, remaining=3)


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class OwnerCheckBrowserTest(unittest.TestCase):
    def test_owner_flow_at_both_widths(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC))) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                with sync_playwright() as pw:
                    with pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage']) as browser:
                        for width in (390, 1280):
                            with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                                self.exercise(context, f'http://127.0.0.1:{server.server_port}', width)
            finally:
                server.shutdown()
                worker.join()

    def exercise(self, context, base, width):
        from playwright.sync_api import expect
        token = 'a' * 64
        calls = []
        state = dict(READ)

        def rpc(route):
            request = route.request
            self.assertEqual(request.method, 'POST')
            self.assertNotIn('referer', request.headers)
            self.assertNotIn(token, request.url)
            args = request.post_data_json
            calls.append(args)
            if args['p_token'] != token:
                return route.fulfill(content_type='application/json', body='null')
            if request.url.endswith('/pf_owner_check_answer'):
                state.update(answer=args['p_answer'], suggested_amount=args['p_amount'],
                             suggested_monthly=args['p_monthly'], remaining=3 - sum('p_answer' in call for call in calls))
            return route.fulfill(json=state)

        context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base + '/') else r.abort())
        context.route('**/js/config/appConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=
                      'export const APP_CONFIG={SUPABASE_URL: location.origin, SUPABASE_KEY:"test-only"}'))
        context.route('**/rest/v1/rpc/pf_owner_check_*', rpc)
        page = context.new_page()
        page.set_default_timeout(8000)
        url = base + '/jamsilsari/owner-check.html'
        page.goto(url + '#' + token)
        expect(page.get_by_role('heading', name=READ['title'])).to_be_visible()
        self.assertEqual(page.url, url)
        self.assertEqual(calls, [dict(p_token=token)])
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if captures := os.environ.get('LOTTEREAL_OWNER_CAPTURES'):
            page.screenshot(path=str(Path(captures) / f'owner-check-{width}.png'), full_page=True)
        page.get_by_role('button', name='아직 있어요').click()
        expect(page.get_by_text('집주인이 확인한 날짜를 바로 기록해요.')).to_be_visible()
        self.assertEqual(len(calls), 1)
        page.get_by_role('button', name='이대로 보내기').click()
        expect(page.get_by_text('앞으로 2번 더 고칠 수 있어요.', exact=False)).to_be_visible()
        page.get_by_role('button', name='방금 답 고치기').click()
        page.get_by_role('button', name='금액이 바뀌었어요').click()
        page.locator('#amount').fill('12x')
        page.get_by_role('button', name='입력한 내용 확인').click()
        expect(page.get_by_role('alert')).to_contain_text('만원 단위로 딱 떨어지는')
        expect(page.locator('#amount-output')).to_be_empty()
        page.locator('#amount').fill(' ３．５억 ')
        expect(page.locator('#amount-output')).to_have_text('3억 5,000만원')
        page.get_by_role('button', name='입력한 내용 확인').click()
        expect(page.get_by_text('중개사무소가 확인한 뒤 금액을 고쳐요.', exact=False)).to_be_visible()
        page.get_by_role('button', name='이대로 보내기').click()
        expect(page.get_by_text('앞으로 1번 더 고칠 수 있어요.', exact=False)).to_be_visible()
        self.assertEqual(calls[-1], dict(p_token=token, p_answer='price', p_amount=35000, p_monthly=None))
        page.get_by_role('button', name='방금 답 고치기').click()
        page.get_by_role('button', name='거래됐어요').click()
        expect(page.get_by_text('중개사무소가 확인한 뒤 매물을 내려요.')).to_be_visible()
        page.get_by_role('button', name='이대로 보내기').click()
        expect(page.get_by_text('더 고치려면', exact=False)).to_be_visible()
        expect(page.get_by_role('button', name='방금 답 고치기')).to_be_hidden()
        page = context.new_page()
        page.goto(url + '#' + ('b' * 64))
        expect(page.get_by_role('heading', name='확인할 수 없는 링크예요')).to_be_visible()
        expect(page.locator('#unavailable').get_by_role('link')).to_have_attribute('href', 'tel:050714025055')
        self.exercise_admin(context, base, width)

    def exercise_admin(self, context, base, width):
        from playwright.sync_api import expect
        context.route('**/admin-owner-fixture.html', lambda r: r.fulfill(content_type='text/html', body=
                      '<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">'
                      '<link rel="stylesheet" href="/css/admin-simple.css"><body></body></html>'))
        page = context.new_page()
        page.goto(base + '/admin-owner-fixture.html')
        page.evaluate('''async () => {
          const {mountAdminOwnerCheck} = await import('/js/adminOwnerCheck.mjs');
          const item = {id:'00000000-0000-4000-8000-000000000152'};
          const id = '10000000-0000-4000-8000-000000000152';
          const task = {id,listing_id:item.id,title:'합성 매매',answer:'closed',amount:null,monthly:null,overdue:false,version:1};
          const overdue = {...task,id:'20000000-0000-4000-8000-000000000152',title:'합성 미응답',answer:null,overdue:true,version:0};
          const state = {listings:[{listing_id:item.id,active:true,owner_confirmed_at:null}],tasks:[task,overdue]};
          window.rpcChanges = [];
          const owner = mountAdminOwnerCheck({onChanged() {}, editPrice() { return false; }, async rpc(name, args) {
            if (name === 'pf_owner_check_enabled') return true;
            if (name.endsWith('_list')) return structuredClone(state);
            window.rpcChanges.push([name,args]);
            if (name.endsWith('_issue')) return {id,token:'a'.repeat(64)};
            if (name.endsWith('_review')) state.tasks = state.tasks.filter(row => row.id !== args.p_id);
            return true;
          }});
          const tasks = document.createElement('button');
          tasks.textContent = '집주인이 답했어요';
          tasks.addEventListener('click',owner.openTasks);
          document.body.append(owner.linkButton(item),tasks);
        }''')
        page.get_by_role('button', name='집주인에게 물어보기').click()
        dialog = page.get_by_role('dialog')
        dialog.get_by_role('button', name='링크 만들기').click()
        expect(dialog.get_by_role('textbox')).to_have_value(re.compile(r'owner-check\.html#[a-f0-9]{64}$'))
        expect(dialog.get_by_role('link', name='문자 앱 열기')).to_have_attribute('href', re.compile(r'^sms:.*body='))
        dialog.get_by_role('button', name='문구와 링크 복사').click()
        page.evaluate("document.querySelector('.admin-owner-dialog a').addEventListener('click', event => event.preventDefault())")
        dialog.get_by_role('link', name='문자 앱 열기').click()
        page.wait_for_function("rpcChanges.filter(([name]) => name.endsWith('_sent')).length === 1")
        if captures := os.environ.get('LOTTEREAL_OWNER_CAPTURES'):
            page.screenshot(path=str(Path(captures) / f'admin-owner-link-{width}.png'))
        dialog.get_by_role('button', name='링크 취소').click()
        expect(dialog.get_by_role('status')).to_have_text('링크를 취소했습니다.')
        dialog.get_by_role('button', name='닫기').click()
        page.get_by_role('button', name='집주인이 답했어요').click()
        expect(dialog.get_by_text('보낸 지 3일이 지났지만 아직 답이 없어요.')).to_be_visible()
        if captures := os.environ.get('LOTTEREAL_OWNER_CAPTURES'):
            page.screenshot(path=str(Path(captures) / f'admin-owner-tasks-{width}.png'))
        dialog.get_by_role('button', name='거래 완료로 반영').click()
        expect(dialog.get_by_text('합성 매매')).to_have_count(0)
        dialog.get_by_role('button', name='전화로 확인했어요').click()
        expect(dialog.get_by_role('status')).to_contain_text('처리했습니다.')
        self.assertEqual(page.evaluate('rpcChanges.slice(-2).map(([,a]) => [a.p_version, a.p_action])'),
                         [[1, 'apply_closed'], [0, 'ignore']])
