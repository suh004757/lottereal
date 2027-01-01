"""One conversation, from the visitor's page and from the admin page, with invented data."""
import json
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

TOKEN, OTHER = 'a' * 64, 'b' * 64
LISTING = '00000000-0000-4000-8000-000000000087'
QUESTION = '문의 유형: 매물 문의\n문의 내용: 지금도 볼 수 있나요?'
ADMIN = '''<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/css/admin-theme.css"><link rel="stylesheet" href="/css/admin-board.css"><body><main id="root"></main>
<script type="module">
import {mountInquiryThread} from '/js/adminInquiryThread.mjs';
const call = async (name,body) => { const r = await fetch('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body)}); if (!r.ok) throw new Error(name); return r.json(); };
const button = (text,act) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = act; return b; };
const accountId = location.search === '?other' ? 'test-admin-b' : 'test-admin-a';
mountInquiryThread({id:'one',phone:'010-0000-0000'},document.querySelector('#root'),{call,button,accountId,onAnswered:() => { window.answered = true; }});
</script></body></html>'''


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class InquiryThreadBrowserTest(unittest.TestCase):
    def test_question_answer_and_reply(self):
        from playwright.sync_api import expect
        with sync_playwright() as runtime:
            chrome = CHROME or runtime.chromium.executable_path
            if not Path(chrome).is_file():
                self.skipTest('Chromium is required')
            with runtime.chromium.launch(executable_path=chrome) as browser:
                for width in (360, 390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                        self.flow(context, expect, width)

    def ask(self, page, expect, sent, fail):
        count, send = len(sent), page.get_by_role('button', name='문의 남기기')
        send.click()
        expect(page.locator('.visit-form [role=alert]')).to_contain_text('국내 전화번호')
        page.get_by_label('무엇이 궁금하세요?').fill('이번 주에 볼 수 있나요?')
        page.get_by_label('전화번호 (필수)').fill('010-0000-0000')
        send.click()
        expect(page.locator('.visit-form [role=alert]')).to_contain_text('동의에 체크')
        page.locator('[name=privacy]').check()
        fail.append(True)
        send.click()
        expect(page.locator('.visit-form [role=alert]')).to_contain_text('문의를 보내지 못했어요')
        expect(page.get_by_label('무엇이 궁금하세요?')).to_have_value('이번 주에 볼 수 있나요?')
        send.click()
        expect(page.locator('#talk-content')).to_be_visible()
        self.assertEqual(len(sent), count + 1)
        self.assertEqual(sent[-1]['p_metadata']['source_channel'], 'platform')

    def window(self, page, panel, expect, messages, shots):
        field = panel.get_by_label('이어서 물어보기')
        field.fill('주차도 되나요?')
        field.press('Shift+Enter')
        field.press('Enter')
        expect(panel.locator('.talk-mine').last).to_contain_text('주차도 되나요?')
        self.assertEqual(len(messages), 1)
        if shots:
            page.screenshot(path=f'{shots}/ask-window.png')
        field.press('Escape')
        expect(panel).to_be_hidden()
        start = page.locator('.ask-float')
        expect(start).to_be_focused()
        expect(start).to_have_text('내 문의 보기')
        start.click()
        expect(panel.locator('.talk-mine')).to_have_count(2)
        panel.get_by_role('link', name='문의 목록과 새 문의').click()
        expect(panel.get_by_role('heading', name='이 기기에서 남긴 문의')).to_be_visible()
        self.assertNotIn(TOKEN, page.url)
        panel.get_by_role('button', name='닫기').click()
        expect(panel).to_be_hidden()
        page.set_viewport_size({'width': 800, 'height': 900})
        start.click()
        page.wait_for_url('**/inquiry.html')
        page.set_viewport_size({'width': 1280, 'height': 900})
        messages.clear()

    def flow(self, context, expect, width):
        origin, messages, fail, seen, sent = 'http://127.0.0.1', [], [], [], []

        def serve(route):
            url = urlsplit(route.request.url)
            if url.hostname != '127.0.0.1':
                if 'inquiry.html' in route.request.frame.url:
                    seen.append(url.hostname)
                return route.abort()
            if url.path.startswith('/rest/v1/rpc/'):
                name, args = url.path.rsplit('/', 1)[1], json.loads(route.request.post_data)
                if fail:
                    fail.pop()
                    return route.fulfill(status=503, body='')
                if name == 'pf_submit_inquiry_with_link':
                    sent.append(args)
                    return route.fulfill(json={'token': TOKEN})
                if name == 'pf_inquiry_read':
                    return route.fulfill(json=None if args['p_token'] != TOKEN else {
                        'title': '삼전동 전세 1억', 'listing_id': LISTING, 'created_at': '2027-01-01T01:00:00Z', 'question': QUESTION, 'messages': messages})
                if name == 'pf_inquiry_write':
                    messages.append({'sender': 'customer', 'signed_as': None, 'body': args['p_body'], 'created_at': '2027-01-01T03:00:00Z'})
                if name == 'pf_admin_inquiry_answer':
                    messages.append({'sender': 'office', 'signed_as': args['p_signed_as'], 'body': args['p_body'], 'created_at': '2027-01-01T02:00:00Z'})
                return route.fulfill(json={'token': OTHER} if name == 'pf_admin_inquiry_link' else messages)
            if url.path == '/js/config/appConfig.js':
                return route.fulfill(content_type='text/javascript', body='export const APP_CONFIG={SUPABASE_URL: location.origin, SUPABASE_KEY:"test-only"}')
            if url.path == '/admin-thread.html':
                return route.fulfill(content_type='text/html', body=ADMIN)
            asset = (PUBLIC / url.path.lstrip('/')).resolve()
            if asset.is_file() and asset.is_relative_to(PUBLIC):
                return route.fulfill(path=asset, content_type='text/javascript' if asset.suffix in ('.js', '.mjs') else None)
            return route.fulfill(status=404)

        context.route('**/*', serve)
        shots = os.environ.get('OFFICE_CAPTURES')
        page = context.new_page()
        page.set_default_timeout(5000)
        page.goto(origin + '/jamsilsari/me.html')
        start = page.locator('.ask-float')
        expect(start).to_have_text('문의하기')
        if shots:
            page.screenshot(path=f'{shots}/ask-float-{width}.png')
        start.click()
        panel = page.get_by_role('dialog', name='문의하기')
        if width >= 900:
            expect(panel).to_be_visible()
            self.assertTrue(page.url.endswith('/me.html'), 'a computer keeps the page in view')
        expect(page.get_by_role('heading', name='새로 문의하기')).to_be_visible()
        expect(page.locator('#talk-list')).to_be_hidden()
        if shots:
            page.screenshot(path=f'{shots}/ask-start-{width}.png', full_page=True)
        self.ask(page, expect, sent, fail)
        self.assertEqual((sent[-1]['p_listing_id'], sent[-1]['p_listing_title']), (None, '일반 문의'))
        if width >= 900:
            self.window(page, panel, expect, messages, shots)
        page.goto(origin + '/jamsilsari/inquiry.html?source=zigbang&ref=50181019')
        expect(page.get_by_role('heading', name='직방 매물번호 50181019 문의')).to_be_visible()
        self.ask(page, expect, sent, fail)
        self.assertIn('50181019', sent[-1]['p_message'])
        self.assertEqual(sent[-1]['p_metadata']['came_from'], 'zigbang')
        page.goto(origin + '/songpa-samgong-building.html')
        page.locator('#lr-knowledge-widget').wait_for(state='attached')
        page.locator('[data-corporate-inquiry]').first.click()
        expect(page.get_by_role('heading', name='삼공빌딩 문의')).to_be_visible()
        self.ask(page, expect, sent, fail)
        self.assertEqual(sent[-1]['p_listing_id'], '4b2080fa-ebc5-4363-a801-ca1be33add3e')
        self.assertEqual(sent[-1]['p_metadata']['came_from'], 'lottereal')
        seen.clear()
        page.evaluate('localStorage.clear()')
        page.goto(origin + '/jamsilsari/status.html')
        page.goto(origin + '/jamsilsari/inquiry.html#' + OTHER)
        expect(page.get_by_role('heading', name='이 문의를 열 수 없어요')).to_be_visible()
        page.goto(origin + '/jamsilsari/inquiry.html#' + TOKEN)
        expect(page.locator('.talk-mine p')).to_have_text('지금도 볼 수 있나요?')
        self.assertNotIn(TOKEN, page.url)
        expect(page.locator('#talk-wait')).to_be_visible()

        desk = context.new_page()
        desk.set_default_timeout(5000)
        page.evaluate("localStorage.setItem('lr-admin-answer-name', '예전 이름')")
        desk.goto(origin + '/admin-thread.html')
        expect(desk.get_by_text('아직 주고받은 글이 없습니다.')).to_be_visible()
        expect(desk.get_by_label('직책과 이름')).to_have_value('')
        self.assertIsNone(desk.evaluate("localStorage.getItem('lr-admin-answer-name')"))
        desk.get_by_label('손님에게 답하기').fill('네, 토요일에 볼 수 있습니다. <b>굵게</b>')
        desk.get_by_role('button', name='답 남기기').click()
        expect(desk.get_by_text('직책과 이름을 적어 주세요.', exact=False)).to_be_visible()
        desk.get_by_label('직책과 이름').fill('소속공인중개사 예시')
        fail.append(True)
        desk.get_by_role('button', name='답 남기기').click()
        expect(desk.get_by_text('답을 저장하지 못했습니다.', exact=False)).to_be_visible()
        expect(desk.get_by_label('손님에게 답하기')).to_have_value('네, 토요일에 볼 수 있습니다. <b>굵게</b>')
        desk.get_by_role('button', name='답 남기기').click()
        expect(desk.get_by_text('답을 남겼습니다.', exact=False)).to_be_visible()
        self.assertTrue(desk.evaluate('window.answered'))
        desk.get_by_role('button', name='답했다고 문자로 알리기').click()
        expect(desk.get_by_label('보낼 문자')).to_have_value('안녕하세요, 롯데부동산입니다. 남겨 주신 문의에 답을 드렸습니다. 아래에서 보시고 이어서 물어보셔도 됩니다.\nhttps://lottes.co.kr/jamsilsari/inquiry.html#' + OTHER)
        self.assertTrue(desk.get_by_role('link', name='문자 앱 열기').get_attribute('href').startswith('sms:01000000000?body='))
        self.assertTrue(desk.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if shots:
            desk.screenshot(path=f'{shots}/thread-admin-{width}.png', full_page=True)
        self.assertEqual(desk.evaluate("localStorage.getItem('lr-admin-answer-name:test-admin-a')"),'소속공인중개사 예시')
        desk.goto(origin + '/admin-thread.html?other')
        expect(desk.get_by_label('직책과 이름')).to_have_value('')
        desk.goto(origin + '/admin-thread.html')
        expect(desk.get_by_label('직책과 이름')).to_have_value('소속공인중개사 예시')
        desk.close()

        page.bring_to_front()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(page.locator('.talk-office')).to_contain_text('롯데공인중개사사무소 소속공인중개사 예시')
        expect(page.locator('.talk-office p')).to_have_text('네, 토요일에 볼 수 있습니다. <b>굵게</b>')
        expect(page.locator('#talk-wait')).to_be_hidden()
        page.get_by_role('button', name='보내기', exact=True).click()
        expect(page.locator('#talk-notice')).to_have_text('보낼 말을 적어 주세요.')
        page.get_by_label('이어서 물어보기').fill('토요일 오전 11시에 갈게요')
        fail.append(True)
        page.get_by_role('button', name='보내기', exact=True).click()
        expect(page.locator('#talk-notice')).to_contain_text('보내지 못했어요')
        expect(page.get_by_label('이어서 물어보기')).to_have_value('토요일 오전 11시에 갈게요')
        page.get_by_role('button', name='보내기', exact=True).click()
        expect(page.locator('.talk-mine').last).to_contain_text('토요일 오전 11시에 갈게요')
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        if shots:
            page.screenshot(path=f'{shots}/thread-visitor-{width}.png', full_page=True)
        page.goto(origin + '/jamsilsari/status.html')
        page.goto(origin + '/jamsilsari/inquiry.html')
        page.get_by_role('link', name='삼전동 전세 1억').click()
        expect(page.locator('.talk-office')).to_be_visible()
        page.get_by_role('button', name='이 기기에서 지우기').click()
        expect(page.get_by_role('heading', name='새로 문의하기')).to_be_visible()
        expect(page.locator('#talk-list')).to_be_hidden()
        self.assertEqual(seen, [], 'this private page calls no other host')


if __name__ == '__main__':
    unittest.main()
