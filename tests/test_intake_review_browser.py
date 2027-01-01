import unittest
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC
from tests.test_international_browser_e2e import CHROME, sync_playwright

FIRST = '11111111-1111-4111-8111-111111111111'
SECOND = '22222222-2222-4222-8222-222222222222'
SESSION = 'jamsilsari-member-session'


@unittest.skipUnless(sync_playwright and CHROME, 'Chromium required')
class IntakeReviewBrowserTest(unittest.TestCase):
    def test_checkpoint_sits_inside_its_request(self):
        from playwright.sync_api import expect
        def action(context, pending, sent):
            page = context.new_page()
            page.goto(BASE + '/jamsilsari/terms.html')
            page.evaluate('''async () => {
              const {mountRequestCheckpoint,checkpointDue} = await import('/js/adminRequestCheckpoint.mjs');
              const rows = [{id:'a',kind:'seek',result:'no_match',next_on:'2026-12-01'},{id:'b',kind:'owner'}];
              window.saved = [];
              const api = {rpc:async(name,args) => {if(name.endsWith('_queue')) return rows;window.saved.push(args);return true;}};
              document.body.replaceChildren();
              mountRequestCheckpoint(document.body,api,'seek','a',{onSaved:()=>{window.told=true;}});
              window.due = [checkpointDue(rows,'seek'),checkpointDue(rows,'owner'),checkpointDue([{kind:'seek'}],'seek'),checkpointDue(null,'seek')];
            }''')
            self.assertEqual(page.evaluate('window.due'),[1,0,1,0])
            page.get_by_text('확인 결과 남기기',exact=True).click()
            result = page.get_by_role('combobox',name='확인 결과')
            expect(result).to_have_value('no_match')
            day = page.get_by_label('다음 확인일')
            day.fill(day.get_attribute('min'))
            page.get_by_role('button',name='확인 결과 저장').click()
            expect(page.get_by_text('저장했습니다.')).to_be_visible()
            self.assertEqual(page.evaluate('[window.saved[0].p_kind,window.saved[0].p_id,window.saved[0].p_result,window.told]'),['seek','a','no_match',True])
        self.exercise(action)

    def exercise(self, action, *, catalog='hold'):
        pending, sent = [], []
        def route(r):
            path = urlsplit(r.request.url).path
            if not r.request.url.startswith(BASE + '/'):
                return r.abort()
            if path == '/jamsilsari/js/client.mjs':
                return r.fulfill(content_type='text/javascript', body='''export const getClient = () => ({
                  auth:{onAuthStateChange(callback){window.authFixture=callback;}},
                  rpc:async(name,args)=>{if(name.startsWith('pf_submit_seek')) await fetch('/test-submit',{method:'POST',body:JSON.stringify(args)});
                  return {data:name==='pf_seek_enabled'};}});''')
            if path == '/test-submit':
                sent.append(r.request.post_data_json)
                return r.fulfill(json=True)
            if path.endswith(('/data/complexes.json','/data/form-complexes.json')):
                if catalog == 'hold':
                    pending.append(r)
                    return
                if catalog == 'fail': return r.fulfill(status=503)
            asset = PUBLIC / path.lstrip('/')
            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                return r.fulfill(path=asset, content_type={'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html; charset=utf-8'}.get(asset.suffix))
            return r.fulfill(status=404)
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME,args=['--no-sandbox']) as browser:
            with browser.new_context() as context:
                context.route('**/*',route)
                action(context,pending,sent)

    def test_account_change_storage_and_restored_pages(self):
        from playwright.sync_api import expect
        def action(context, pending, sent):
            other = context.new_page()
            other.goto(BASE + '/jamsilsari/terms.html')
            page = context.new_page()
            for name in ('seek','request'):
                with self.subTest(page=name):
                    other.evaluate('([key,id])=>localStorage.setItem(key,JSON.stringify({user:{id}}))',[SESSION,FIRST])
                    if name == 'request':
                        page.goto(BASE + '/jamsilsari/terms.html')
                        page.evaluate('id=>sessionStorage.setItem("building-register-handoff:customer",JSON.stringify({actor:id,address:"시험용 이전 주소",expires:Date.now()+60000}))',FIRST)
                    page.goto(f'{BASE}/jamsilsari/{name}.html')
                    contact = page.locator(f'input[name={"phone" if name=="seek" else "owner_phone"}]')
                    person = page.locator(f'input[name={"name" if name=="seek" else "owner_name"}]')
                    if name == 'request': expect(page.locator('[name=address_text]')).to_have_value('시험용 이전 주소')
                    contact.fill('01000000000');person.fill('시험 이름')
                    other.evaluate('([key,id])=>localStorage.setItem(key,JSON.stringify({user:{id},refreshed:true}))',[SESSION,FIRST])
                    page.evaluate('''id=>{
                      window.authFixture("INITIAL_SESSION",null);
                      window.authFixture("TOKEN_REFRESHED",{user:{id}});
                      window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
                    }''',FIRST)
                    expect(contact).to_have_value('01000000000')
                    other.evaluate('([key,id])=>localStorage.setItem(key,JSON.stringify({user:{id}}))',[SESSION,SECOND])
                    expect(contact).to_have_value('',timeout=2500);expect(person).to_have_value('')
                    if name == 'request': expect(page.locator('[name=address_text]')).to_have_value('')
                    contact.fill('01000000000')
                    page.evaluate('key=>{localStorage.removeItem(key);window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));}',SESSION)
                    expect(contact).to_have_value('',timeout=2500)
        self.exercise(action,catalog='fail')

    def test_seek_submits_with_pending_or_failed_catalog(self):
        from playwright.sync_api import expect
        for mode in ('hold','fail','late'):
            def action(context, pending, sent):
                page = context.new_page()
                page.goto(BASE + '/jamsilsari/seek.html?complex=park-rio')
                choice = page.locator('#seek-places label').filter(has_text='삼전동')
                expect(choice).to_be_visible(timeout=2500)
                choice.click()
                page.locator('[name=budget_manwon]').fill('120000')
                page.locator('[name=phone]').fill('01000000000')
                page.locator('[name=privacy_consent]').check()
                if mode in ('hold','late'):
                    self.assertEqual(len(pending), 2)
                if mode == 'late':
                    with page.expect_response('**/data/complexes.json'):
                        for r in pending:
                            asset = PUBLIC / urlsplit(r.request.url).path.lstrip('/')
                            r.fulfill(path=asset, content_type='application/json')
                    expect(page.get_by_role('checkbox',name='삼전동',exact=True)).to_be_checked()
                    search = page.locator('#seek-place')
                    search.fill('갤러리아')
                    expect(page.get_by_role('option',name='갤러리아팰리스')).to_be_visible()
                    search.press('Escape')
                page.get_by_role('button',name='조건 보내기').click()
                expect(page.get_by_role('heading',name='조건을 받았습니다')).to_be_visible()
                self.assertEqual([r['p_places'] for r in sent], [['삼전동']])
                if mode == 'hold':
                    for r in pending: r.abort()
            with self.subTest(catalog=mode): self.exercise(action,catalog='hold' if mode == 'late' else mode)
