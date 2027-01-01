"""Form regressions in default-UA Chromium. All writes and remote traffic are intercepted."""
import re
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_listing_number_browser import CLIENT, AD

ORIGIN = 'http://127.0.0.1'
PHONE = '  ＋８２ (０)１０‑００００−００００  '


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class FormInputBrowserTest(unittest.TestCase):
    def test_forms(self):
        from playwright.sync_api import expect

        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            for width in (390, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    page = ctx.new_page()
                    page.set_default_timeout(4000)
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    self.fixture(ctx)
                    self.search(page, width, expect)
                    self.failed_forms(page, expect)
                    self.visit_and_report(page, expect)
                    self.inquiry(page, expect)
                    self.listing_inquiry(page, expect)
                    self.price_page_homes(page, expect)
                    self.inquiry_chat(page, expect)
                    self.assertEqual(errors, [])

    def fixture(self, context):
        client = CLIENT.replace('async rpc(name,args){', '''async rpc(name,args){
          if (['pf_seek_enabled','pf_request_status_enabled'].includes(name)) return {data:true};
          if (/^pf_submit_/.test(name) || name==='report_member_listing') {
            (window.writes ??= []).push([name,args]);
            if (name==='pf_submit_visit_with_status') return {error:{code:'22023',message:window.writes.length===1?'invalid visit submission':'invalid visit choices'}};
            if (name==='report_member_listing') return {error:{code:window.writes.length===1?'22023':'NETWORK'}};
            return {error:{code:name==='pf_submit_listing_request_with_status'?'22023':'55000'}};
          }
        ''')

        def route(r):
            url = urlsplit(r.request.url)
            if url.hostname != '127.0.0.1':
                return r.abort()
            if url.path == '/rest/v1/rpc/pf_visit_enabled':
                return r.fulfill(json=True)
            if r.request.method not in ('GET', 'HEAD'):
                return r.abort()
            if url.path == '/jamsilsari/js/client.mjs':
                return r.fulfill(body=client, content_type='text/javascript')
            if url.path == '/js/config/appConfig.js':
                return r.fulfill(body="export const APP_CONFIG={SUPABASE_URL:location.origin,SUPABASE_KEY:'test-only'}", content_type='text/javascript')
            if url.path == '/js/contactInquiry.js':
                script = (PUBLIC / 'js/contactInquiry.js').read_text().replace('./services/backendAdapter.js', './inquiry-test-adapter.js')
                return r.fulfill(body=script, content_type='text/javascript')
            if url.path == '/js/inquiry-test-adapter.js':
                return r.fulfill(body='export const getListingById=async id=>id==="3c04f5dd-dcb3-46ca-9332-e7cde6f9b421"?{id,title:"시험 단기임대",listing_number:"방이 1번",is_imported:false}:null; export async function createInquiry(payload){window.inquiry=payload;return {success:true,persisted:true}}', content_type='text/javascript')
            path = (PUBLIC / url.path.lstrip('/')).resolve()
            if path.is_relative_to(PUBLIC) and path.is_file():
                return r.fulfill(path=path, content_type='text/javascript' if path.suffix in ('.js', '.mjs') else None)
            return r.fulfill(status=404)

        context.route('**/*', route)

    def goto(self, page, name):
        page.goto(ORIGIN + '/jamsilsari/' + name)

    def check_layout(self, page, target):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
        box = target.bounding_box()
        self.assertGreaterEqual(min(box['height'], box['width']), 44)
        ratio = target.evaluate('''el => {
          const rgb = c => c.match(/[\\d.]+/g).map(Number);
          const lum = c => c.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
          const layers = []; for(let e=el;e;e=e.parentElement) layers.unshift(rgb(getComputedStyle(e).backgroundColor));
          const bg = layers.reduce((back,c)=>back.map((v,i)=>v*(1-(c[3]??1))+c[i]*(c[3]??1)),[255,255,255]);
          const [lo,hi] = [lum(bg),lum(rgb(getComputedStyle(el).color))].sort((x,y)=>x-y); return (hi+.05)/(lo+.05);
        }''')
        self.assertGreaterEqual(ratio, 4.5)

    def search(self, page, width, expect):
        self.goto(page, 'index.html?type=%EC%A0%84%EC%84%B8')
        mobile = width < 1104
        if mobile:
            page.locator('#open-conditions').click()
        expect(page.locator('#maxPrice-help')).to_be_attached()
        amount = page.locator('[name=maxPrice]')
        amount.fill('1,000,000,000')
        expect(amount).to_have_value('1,000,000,000')
        expect(page.locator('#maxPrice-help')).to_be_empty()
        if mobile:
            page.locator('#sheet-type').select_option('월세')
            expect(amount).to_have_value('1,000,000,000')
        apply = page.get_by_role('button', name='조건 적용')
        apply.click() if mobile else amount.press('Enter')
        error = page.locator('#filter-sheet #filter-error' if mobile else '#filter-error')
        expect(error).to_contain_text('한도 안의 금액')
        amount.fill(' ３．５억 ')
        expect(page.locator('#maxPrice-help')).to_have_text('3억 5,000만원')
        self.check_layout(page, amount)
        apply.click() if mobile else amount.press('Enter')
        expect(page).to_have_url(re.compile(r'maxPrice=35000'))

    def failed_forms(self, page, expect):
        self.goto(page, 'seek.html?type=%EC%9B%94%EC%84%B8&place=%EC%9E%A0%EC%8B%A4%EB%8F%99')
        form = page.locator('#seek-form')
        form.locator('#budget').fill('3억 5천만원')
        form.locator('#monthly').fill('1.5')
        form.locator('[name=phone]').fill(PHONE)
        form.locator('[name=privacy_consent]').check()
        send = form.locator('button[type=submit]')
        send.click()
        expect(form.locator('#error-monthly')).to_contain_text('딱 떨어지는')
        expect(form.locator('#monthly-output')).to_be_empty()
        self.assertIsNone(page.evaluate('window.writes'))
        form.locator('#monthly').fill('100만원')
        send.click()
        self.assert_failed(page, '#seek-status', expect)
        expect(send).to_be_disabled()
        expect(form.locator('#budget')).to_have_value('3억 5천만원')
        self.assertEqual(page.evaluate('window.writes[0][1].p_budget_manwon'), 35000)

        self.goto(page, 'office-join.html')
        form = page.locator('#join-form')
        for key, value in {'office_name':'합성 사무소','registration_no':'등록번호： 제 ０００００－２０００－０００００ 호','applicant_name':'합성 신청인','phone':PHONE,'message':'🙂'*301}.items():
            form.locator(f'[name={key}]').fill(value)
        form.locator('[name=role]').select_option('대표')
        form.locator('[name=privacy_consent]').check()
        send = form.locator('button[type=submit]')
        send.click()
        expect(form.locator('#error-message')).to_contain_text('300자를 넘었어요')
        expect(form.locator('[name=message]')).to_have_value('🙂'*301)
        form.locator('[name=message]').fill('🙂'*300)
        send.click()
        self.assert_failed(page, '#join-status', expect)
        expect(send).to_be_disabled()
        expect(form.locator('[name=message]')).to_have_value('🙂'*300)
        self.assertEqual(page.evaluate('window.writes[0][1].p_registration_no'), '00000-2000-00000')

        self.goto(page, 'request.html')
        form = page.locator('#request-form')
        for key, value in {'transaction_type':'매매','property_type':'빌라','owner_role':'소유자'}.items():
            form.locator(f'[name={key}]').select_option(value)
        expect(form.locator('[name=complex_name]')).to_be_hidden()
        form.locator('.request-extras > summary').click()
        for key, value in {'district':'합성동','address_text':'시험시 합성동 0','owner_name':'합성 신청','owner_phone':PHONE,'price_manwon':'3.5억','area_m2':' ８４㎡ '}.items():
            form.locator(f'[name={key}]').fill(value)
        for key in ('privacy_consent','optional_consent','brokerage_consent'):
            form.locator(f'[name={key}]').check()
        expect(form.locator('output[for=price_manwon]')).to_have_text('3억 5,000만원')
        form.locator('button[type=submit]').click()
        self.assert_failed(page, '#request-status', expect)
        args = page.evaluate('window.writes[0][1]')
        self.assertEqual((args['p_price_manwon'], args['p_area_m2'], args['p_owner_phone']), ('35000', 84, '01000000000'))

    def assert_failed(self, page, status, expect):
        call = page.locator(status + ' + div a[href^="tel:"]')
        expect(call).to_be_visible()
        self.check_layout(page, call)

    def visit_and_report(self, page, expect):
        self.goto(page, 'visit.html?id=' + AD)
        form = page.locator('#visit-form')
        form.locator('[name=days]').first.check()
        form.locator('[name=times]').first.check()
        form.locator('[name=phone]').fill(PHONE)
        form.locator('[name=privacy]').check()
        send = form.locator('button[type=submit]')
        send.click()
        self.assert_failed(page, '[data-visit-message]', expect)
        expect(page.locator('[data-visit-message]')).not_to_contain_text('날짜')
        send.click()
        expect(page.locator('[data-visit-message]')).to_contain_text('날짜와 시간대')
        self.assertEqual(page.evaluate('window.writes[0][1].p_phone'), '01000000000')

        # Mount the actual detail component with a synthetic listing and the same fake RPC.
        self.goto(page, 'index.html')
        expect(page.locator('#maxPrice-help')).to_be_attached()
        page.evaluate('''async id=>{
          const {memberPublicDetail}=await import('./js/memberPublicPage.mjs');
          const {getClient}=await import('./js/client.mjs');
          const root=document.querySelector('main'); root.replaceChildren();
          memberPublicDetail(root,{id,title:'시험 매물',transaction_type:'전세',dong:'합성동',last_confirmed_at:new Date().toISOString(),legal_display:{deposit:35000,area:84},legal:[],registered_phone:'02-0000-0000'},async (listing_id,kind)=>{
            const {error}=await getClient().rpc('report_member_listing',{listing_id,kind});if(error) throw error;
          });
        }''', AD)
        page.get_by_text('매물 신고', exact=True).click()
        reason = page.get_by_label('신고 사유')
        send = page.get_by_role('button', name='신고 접수')
        expect(reason).to_have_value('')
        send.click()
        self.assertIsNone(page.evaluate('window.writes'))
        reason.select_option('기타')
        send.click()
        expect(page.get_by_text('신고가 접수되지 않았어요.', exact=False)).to_be_visible()
        expect(reason).to_have_value('기타')
        expect(send).to_be_enabled()
        send.click()
        expect(page.get_by_text('접수 여부를 확인하지 못했습니다.', exact=False)).to_be_visible()
        expect(send).to_be_disabled()
        self.assertEqual(page.evaluate('window.writes.length'), 2)

    def inquiry(self, page, expect):
        page.goto(ORIGIN + '/contact.html')
        form = page.locator('[data-inquiry-mvp-form]')
        form.locator('[name=privacyConsent]').check()
        phone = form.locator('[name=phone]')
        phone.fill('123456789')
        send = form.locator('button[type=submit]')
        send.click()
        expect(page.locator('[data-inquiry-status]')).to_contain_text('국내 전화번호')
        self.assertIsNone(page.evaluate('window.inquiry'))
        phone.fill(PHONE)
        name = form.locator('[name=name]')
        name.fill('🙂'*81)
        send.click()
        expect(page.locator('[data-inquiry-status]')).to_contain_text('80자를 초과')
        expect(name).to_have_value('🙂'*81)
        name.fill('🙂'*80)
        send.click()
        expect(page.locator('[data-inquiry-status]')).to_contain_text('접수되었습니다')
        self.assertEqual(page.evaluate('window.inquiry.phone'), '01000000000')
        self.check_layout(page, phone)

    def listing_inquiry(self, page, expect):
        """A visitor from a listing sees that listing and only the fields needed to be called back."""
        page.goto(ORIGIN + '/contact.html?from=jamsilsari&listingId=3c04f5dd-dcb3-46ca-9332-e7cde6f9b421#inquiry-options')
        form = page.locator('[data-inquiry-mvp-form]')
        expect(page.locator('[data-asked-name]')).to_have_text('시험 단기임대, 매물번호 방이 1번')
        for hidden in ('[data-external-listing-field]', '[name=sourceChannel]', '[name=inquiryType] >> nth=0'):
            expect(form.locator(hidden)).to_be_hidden()
        expect(form.locator('[name=message]')).to_have_value(re.compile('방이 1번.*들어가고 싶은 날', re.S))
        form.locator('[name=phone]').fill(PHONE)
        form.locator('[name=privacyConsent]').check()
        form.locator('button[type=submit]').click()
        expect(page.locator('[data-inquiry-status]')).to_contain_text('접수되었습니다')
        self.assertIn('방이 1번', page.evaluate('JSON.stringify(window.inquiry)'))
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)

    def price_page_homes(self, page, expect):
        """Price pages show open homes of their own neighborhood and nothing at all when there are none."""
        page.goto(ORIGIN + '/villas/samjeon.html')
        homes = page.locator('[data-price-listings]')
        expect(homes.get_by_role('heading')).to_contain_text('1건')
        expect(homes.get_by_role('link')).to_have_attribute('href', re.compile(r'/jamsilsari/listing\.html\?id=' + AD))
        expect(homes.get_by_role('link')).to_contain_text('매물번호 90000001')
        self.check_layout(page, homes.get_by_role('link'))
        page.goto(ORIGIN + '/villas/bangi-dong.html')
        page.wait_for_load_state('networkidle')
        expect(homes).to_be_hidden()

    def inquiry_chat(self, page, expect):
        page.add_style_tag(url=ORIGIN + '/css/knowledge-widget.css')
        page.evaluate('''async () => {
          const {mountInquiryChat} = await import('/js/inquiryChat.js');
          const root = Object.assign(document.createElement('div'),{id:'test-chat'});
          document.querySelector('main').append(root);
          mountInquiryChat(root);
        }''')
        chat = page.locator('#test-chat')
        chat.locator('[data-chat-choice=consultation]').click()
        chat.locator('[data-chat-choice=website]').click()
        name = chat.locator('input[name=name]')
        name.fill('🙂'*81)
        chat.get_by_role('button', name='다음').click()
        expect(chat.get_by_role('alert')).to_contain_text('80자를 초과')
        expect(name).to_have_value('🙂'*81)
        name.fill('🙂'*80)
        chat.get_by_role('button', name='다음').click()
        phone = chat.locator('input[name=phone]')
        phone.fill('123456789')
        chat.get_by_role('button', name='다음').click()
        expect(phone).to_have_value('123456789')
        expect(chat.get_by_role('alert')).to_contain_text('국내 전화번호')
        phone.fill(PHONE)
        expect(chat.locator('#inquiry-chat-field-help')).to_be_visible()
        self.check_layout(page, phone)
        chat.get_by_role('button', name='다음').click()
        expect(chat.locator('[data-chat-choice=anytime]')).to_be_visible()
