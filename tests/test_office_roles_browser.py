"""What a 대표 and a 중개보조원 see on the member office screen. Invented data; no server is contacted."""
import json
import os
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer
from threading import Thread
import unittest

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

OFFICE = '00000000-0000-4000-8000-0000000000aa'
LISTING = '00000000-0000-4000-8000-000000000001'
DISPLAY = {'location': '서울 송파구 잠실동 0, 101동', 'area': 84.5, 'use': '아파트', 'floor': 7, 'total_floors': 20, 'rooms': 3, 'baths': 2,
           'direction': '남향', 'direction_basis': '거실 창 기준', 'approved_on': '2008-09-30', 'move_in': '즉시', 'parking': 1,
           'parking_basis': '세대당', 'fee': 0, 'fee_basis': '관리비 없음', 'deposit': 50000}
MANDATE = {'client_role': '소유자', 'requested_on': '2026-12-01', 'scope': '잠실살이에만'}
PRICE = {'kind': '의뢰인 제시', 'checked_on': '2026-12-01'}
BODY = {'title': '예시 아파트 전세', 'transaction_type': '전세', 'legal_display': DISPLAY, 'mandate_basis': MANDATE, 'price_basis': PRICE,
        'co_brokerage': False, 'photo_paths': []}
ROW = {**BODY, 'id': LISTING, 'office_id': OFFICE, 'status': 'active', 'description': None, 'last_confirmed_at': '2099-01-01T00:00:00Z'}


def request(number, **changes):
    return {'id': f'00000000-0000-4000-8000-00000000010{number}', 'listing_id': None, 'status': 'waiting', 'payload': BODY,
            'current_listing': None, 'requested_name': '예시보조', 'requested_at': '2026-12-30T03:00:00Z', 'decided_name': None,
            'decided_at': None, 'note': None, 'mine': False, 'stale': False, **changes}


CHANGE = {'listing_id': LISTING, 'current_listing': {**ROW}, 'payload': {**BODY, 'legal_display': {**DISPLAY, 'deposit': 48000}}}


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class OfficeRolesBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC)))
        Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f'http://127.0.0.1:{cls.server.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close()

    def open(self, ctx, role, requests, failing=(), *, dismiss=False):
        people = [{'id': f'00000000-0000-4000-8000-00000000020{i}', 'display_name': name, 'role': r, 'joined_at': '2026-12-01T00:00:00Z', 'me': r == role}
                  for i, (name, r) in enumerate([('예시대표', '대표'), ('예시소속', '소속공인중개사'), ('예시보조', '중개보조원')])]
        data = {'member_list_my_listings': [ROW], 'member_my_office_context': {'office_id': OFFICE, 'role': role},
                'member_list_joint_shares': getattr(self, 'shares', []), 'member_list_listing_requests': requests, 'member_list_office_people': people}
        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(self.base) else route.abort())
        ctx.route('**/jamsilsari/js/client.mjs*', lambda route: route.fulfill(content_type='text/javascript', body=f'''
          const session = {{user:{{id:'00000000-0000-4000-8000-000000000062'}},access_token:'fixture'}};
          const data = {json.dumps(data, ensure_ascii=False)}, failing = {json.dumps(list(failing))};
          window.calls = [];
          const client = {{auth:{{getSession:async()=>({{data:{{session}}}}),onAuthStateChange(){{}}}},
            rpc:async (name,args) => {{
              if (failing.includes(name)) return {{data:null,error:{{code:'XX000'}}}};
              if (name in data) return {{data:data[name]}};
              window.calls.push([name,args]); return {{data:null}};
            }}}};
          export const getClient = () => client;
          export const officeInviteClient = () => client;'''))
        page = ctx.new_page(); page.set_default_timeout(7000)
        self.prompts = []
        def handle_dialog(dialog):
            self.prompts.append(dialog.message)
            if dismiss:
                dialog.dismiss()
            else:
                dialog.accept()
        page.on('dialog', handle_dialog)
        page.goto(self.base + '/jamsilsari/office.html')
        return page

    def capture(self, page, name):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
        if out := os.environ.get('OFFICE_CAPTURES'):
            page.screenshot(path=f'{out}/{name}.png', full_page=True)

    def test_shared_joint_listings(self):
        from playwright.sync_api import expect
        base = {'transaction_type': 'monthly', 'neighborhood': '삼전동', 'sale_price': None, 'deposit': 5000, 'monthly_rent': 80, 'received_on': '2026-12-20'}
        ours = '00000000-0000-4000-8000-000000000301'
        self.shares = [{**base, 'id': ours, 'answer': None}, {**base, 'id': ours[:-1] + '2', 'answer': 'ours', 'status': 'available', 'area': 29.7, 'listing_id': LISTING}]
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
            for width in (360, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    page = self.open(ctx, '대표', [])
                    box = page.get_by_role('region', name='롯데부동산과 함께 중개하는 매물')
                    expect(box.get_by_text('삼전동 월세 보증금 5,000만원, 월세 80만원')).to_have_count(2)
                    expect(box.get_by_role('link', name='손님이 보는 화면')).to_have_attribute('href', 'listing.html?id=' + LISTING)
                    self.capture(page, f'joint-shares-{width}')
                    box.get_by_role('button', name='우리가 준 매물이 맞아요').click()
                    expect(box.get_by_text('확인했어요.', exact=False)).to_be_focused()
                    self.assertEqual(page.evaluate('window.calls'), [['member_answer_joint_share', {'p_id': ours, 'p_ours': True}]])
                with browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    page = self.open(ctx, '중개보조원', [])
                    expect(page.get_by_text('대표나 소속공인중개사가 답해 주세요.')).to_be_visible()
                    expect(page.get_by_role('button', name='우리가 준 매물이 맞아요')).to_have_count(0)
            self.shares = []
            with browser.new_context(viewport={'width': 360, 'height': 900}) as ctx:
                page = self.open(ctx, '대표', [])
                expect(page.get_by_role('heading', name='올라가 있는 매물')).to_be_visible()
                expect(page.get_by_text('롯데부동산과 함께 중개하는 매물')).to_have_count(0)
            browser.close()

    def test_edit_warns_only_when_writing_would_be_lost(self):
        from playwright.sync_api import expect
        with sync_playwright() as pw:
            with pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage']) as browser:
                for width in (390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                        page = self.open(ctx, '대표', [], dismiss=True)
                        edit = page.get_by_role('button', name='수정', exact=True)
                        paste = page.locator('#office-paste')
                        form = page.locator('form[aria-labelledby="office-draft-heading"]')
                        title = form.locator('[name=title]')
                        page.get_by_role('button', name='매물 올리기', exact=True).first.click()
                        paste.fill('   ')
                        edit.click()
                        expect(title).to_have_value(ROW['title'])
                        edit.click()
                        title.fill('바꾼 제목')
                        title.fill(ROW['title'])
                        edit.click()
                        self.assertEqual(self.prompts, [])

                        title.fill('바꾼 제목')
                        edit.click()
                        expect(title).to_have_value('바꾼 제목')
                        title.fill(ROW['title'])
                        paste.fill('아직 옮기지 않은 글')
                        edit.click()
                        expect(paste).to_have_value('아직 옮기지 않은 글')
                        self.assertEqual(self.prompts, ['지금 적고 있는 내용이 없어져요. 이 매물을 수정할까요?'] * 2)
                        self.assertEqual(page.evaluate('window.calls'), [])

    def test_resending_does_not_replace_current_writing_without_confirmation(self):
        from playwright.sync_api import expect
        with sync_playwright() as pw:
            with pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage']) as browser:
                for width in (390, 1280):
                    for dismiss in (True, False):
                        with self.subTest(width=width, dismiss=dismiss), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                            declined = request(4, mine=True, status='declined')
                            page = self.open(ctx, '중개보조원', [declined], dismiss=dismiss)
                            page.get_by_role('button', name='매물 적어서 승인 요청하기').click()
                            paste = page.locator('#office-paste')
                            title = page.locator('form[aria-labelledby="office-draft-heading"] [name=title]')
                            paste.fill('삼전동 월세 보증금 3000 월세 90')
                            title.fill('삼전동 새 매물')
                            page.get_by_role('button', name='고쳐서 다시 보내기').click()
                            if dismiss:
                                self.assertEqual(len(self.prompts), 1)
                                expect(title).to_have_value('삼전동 새 매물')
                                expect(paste).to_have_value('삼전동 월세 보증금 3000 월세 90')
                            else:
                                expect(title).to_have_value(BODY['title'])
                                expect(paste).to_have_value('')
                                self.assertEqual(len(self.prompts), 1)
                            self.assertEqual(page.evaluate('window.calls'), [])

    def test_saved_request_cannot_be_submitted_again(self):
        from playwright.sync_api import expect
        with sync_playwright() as pw:
            with pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage']) as browser:
                for width in (390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                        declined = request(4, mine=True, status='declined')
                        page = self.open(ctx, '중개보조원', [declined])
                        resend = page.get_by_role('button', name='고쳐서 다시 보내기')
                        resend.click()
                        form = page.locator('form[aria-labelledby="office-draft-heading"]')
                        submit = form.get_by_role('button', name='승인 요청', exact=True)
                        submit.click()
                        expect(form.get_by_text('승인을 요청했어요.', exact=False)).to_be_visible()
                        self.assertEqual(len(page.evaluate('window.calls')), 1)
                        # On the old screen this looked enabled, but clicking it did nothing.
                        if submit.is_enabled():
                            submit.click()
                            self.assertEqual(len(page.evaluate('window.calls')), 1)
                        expect(submit).to_be_disabled(timeout=1000)
                        expect(resend).to_be_disabled()
                        expect(form.get_by_role('link', name='매물 목록 새로 불러오기')).to_be_focused()

    def test_roles(self):
        from playwright.sync_api import expect
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
            for width in (360, 1280):
                with self.subTest(width=width, role='대표'), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    page = self.open(ctx, '대표', [request(1, **CHANGE), request(2), request(3, **{**CHANGE, 'stale': True})])
                    expect(page.get_by_text('예시대표 님은 대표예요.')).to_be_visible()
                    expect(page.get_by_role('heading', name='확인할 요청 3건')).to_be_visible()
                    self.assertFalse(page.locator('#office-paste').is_visible())
                    cards = page.locator('.office-requests li')
                    expect(cards.nth(0).locator('dd').first).to_have_text('50,000 → 48,000')
                    expect(cards.nth(1).get_by_text('집주인', exact=True)).to_be_visible()
                    expect(cards.nth(2).get_by_role('button', name='승인하고 고치기')).to_be_disabled()
                    self.capture(page, f'owner-{width}')
                    cards.nth(0).get_by_role('button', name='승인하고 고치기').click()
                    expect(page.get_by_role('heading', name='확인할 요청 2건')).to_be_visible()
                    expect(cards.nth(2).get_by_role('button', name='승인하고 고치기')).to_be_disabled()
                    cards.nth(1).get_by_role('button', name='돌려보내기', exact=True).click()
                    cards.nth(1).get_by_role('button', name='가격을 다시 확인해 주세요').click()
                    cards.nth(1).get_by_role('button', name='이유와 함께 돌려보내기').click()
                    expect(cards.nth(1).get_by_text('이유를 적어 돌려보냈어요.')).to_be_visible()
                    page.locator('.office-people > summary').click()
                    self.assertEqual(page.get_by_role('button', name='내보내기').count(), 2)
                    self.capture(page, f'owner-people-{width}')
                    page.get_by_role('button', name='내보내기').last.click()
                    expect(page.get_by_text('내보냈어요.')).to_be_visible()
                    self.assertEqual(page.evaluate('window.calls'), [
                        ['member_decide_listing_request', {'request_id': request(1)['id'], 'approve': True, 'note': None}],
                        ['member_decide_listing_request', {'request_id': request(2)['id'], 'approve': False, 'note': '가격을 다시 확인해 주세요'}],
                        ['member_remove_colleague', {'member_id': '00000000-0000-4000-8000-000000000202'}]])
                    self.assertEqual(len(self.prompts), 2)
                with self.subTest(width=width, role='중개보조원'), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    declined = request(4, mine=True, status='declined', decided_name='예시대표', decided_at='2026-12-30T05:00:00Z', note='가격을 다시 확인해 주세요')
                    page = self.open(ctx, '중개보조원', [request(1, mine=True), declined])
                    expect(page.get_by_text('예시보조 님은 중개보조원이에요.')).to_be_visible()
                    for name in ('재확인', '승인하고 올리기', '내보내기', '수정'):
                        self.assertEqual(page.get_by_role('button', name=name, exact=True).count(), 0, name)
                    expect(page.get_by_text('가격을 다시 확인해 주세요', exact=True)).to_be_visible()
                    self.capture(page, f'assistant-{width}')
                    page.get_by_role('button', name='고쳐서 다시 보내기').click()
                    form = page.locator('form[aria-labelledby="office-draft-heading"]')
                    expect(form.locator('[name=deposit]')).to_have_value('50000')
                    form.locator('[name=deposit]').fill('47000')
                    form.get_by_role('button', name='승인 요청').click()
                    expect(form.get_by_text('승인을 요청했어요.', exact=False)).to_be_visible()
                    self.capture(page, f'assistant-sent-{width}')
                    (name, args), = page.evaluate('window.calls')
                    self.assertEqual((name, args['listing_id'], args['payload']['legal_display']['deposit']), ('member_request_listing', None, 47000))
            with self.subTest('extras fail'), browser.new_context() as ctx:
                page = self.open(ctx, '대표', [], failing=('member_list_listing_requests', 'member_list_office_people'))
                expect(page.get_by_text('승인 요청 목록을 불러오지 못했어요.', exact=False)).to_be_visible()
                expect(page.get_by_role('button', name='재확인')).to_be_visible()
            browser.close()


if __name__ == '__main__':
    unittest.main()
