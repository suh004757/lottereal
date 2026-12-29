"""Run the real public pages in Chromium with invented data and no network backend."""
import json
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

AD = '00000000-0000-4000-8000-000000000072'
OWN = '00000000-0000-4000-8000-000000000073'
CLIENT = r'''
const rows = IDS.map((id,i) => ({id,title:'시험 매물 '+i,price:12300,property_type:'전세',address:'삼전동 9999-1', images:[]}));
const v = [{listing_id:IDS[0],tier:'ad_unconfirmed',publication_stage:'ad_unconfirmed',verified_at:new Date().toISOString(),
 transaction_type:'전세',legal_display:{location:'삼전동 9999-1',use:'다세대',area:59,floor:2,total_floors:4,move_in:'즉시',rooms:2,baths:1,
  approved_on:'2008-01-01',parking:1,parking_basis:'건축물대장상 총',fee:0,fee_basis:'관리비 없음',direction:'남향',direction_basis:'거실',deposit:12300}}];
if (location.pathname.startsWith('/jamsilsari/')) v.push({...v[0],listing_id:IDS[1],tier:'site_visit',publication_stage:null});
const numbers = IDS.map((listing_id,i) => ({listing_id,listing_number:i ? '삼전 3번':'90000001',search_key:i ? '삼전:3':'90000001',is_imported:!i}));
const tables = {property_listings:rows,pf_public_listing_verifications_h1:v,pf_public_listing_numbers:numbers};
const client = {auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
 async rpc(name){return {data:name==='get_external_inquiry_activity' ? {items:['90000001','90000002'].map(listing_number=>({source:'zigbang',listing_number,
 transaction_type:'전세',received_bucket:new Date(Date.now()-3*86400000).toISOString().slice(0,10),activity_kind:'history',status:'received'}))} : []};},
 from(name){let data=[...(tables[name]||[])], single=false;
 return {select(){return this},order(){return this},range(){return this},limit(){return this},or(){data=[];return this},
 gt(k,value){data=data.filter(row=>row[k]>value);return this},eq(k,value){data=data.filter(row=>row[k]===value);return this},
 in(k,values){data=data.filter(row=>values.includes(row[k]));return this},maybeSingle(){single=true;return this},
 then(resolve){resolve(name==='pf_public_listing_numbers' && sessionStorage.getItem('legacy') ? {error:{code:'PGRST205'}} : {data:single?data[0]??null:data})}};}};
export const getClient = () => client;
export const getSupabaseClient = getClient;
'''.replace('IDS', json.dumps([AD, OWN]))


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class ListingNumberBrowserTest(unittest.TestCase):
    def test_cards_details_search_contact_receipts_and_legacy(self):
        from playwright.sync_api import expect
        with sync_playwright() as runtime:
            chrome = CHROME or runtime.chromium.executable_path
            if not Path(chrome).is_file():
                self.skipTest('Chromium is required')
            with runtime.chromium.launch(executable_path=chrome) as browser:
                for width in (360, 390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                        def serve(route):
                            url = urlsplit(route.request.url)
                            if url.hostname != '127.0.0.1':
                                return route.fulfill(status=204)
                            if url.path in ('/js/config/supabaseConfig.js','/jamsilsari/js/client.mjs'):
                                return route.fulfill(body=CLIENT,content_type='text/javascript')
                            if url.path == '/js/config/appConfig.js':
                                return route.fulfill(body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase'};",content_type='text/javascript')
                            asset = (PUBLIC / url.path.lstrip('/')).resolve()
                            if asset.is_file() and asset.is_relative_to(PUBLIC):
                                return route.fulfill(path=asset,content_type='text/javascript' if asset.suffix in ('.js','.mjs') else None)
                            return route.fulfill(status=404)
                        context.route('**/*',serve)
                        page = context.new_page()
                        page.set_default_timeout(4000)
                        origin = 'http://127.0.0.1'
                        def fits():
                            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                        page.goto(origin+'/listings.html')
                        expect(page.locator('.listing-number')).to_have_count(2)
                        fits()
                        for query, label in (('90000001','90000001'),('삼전3','삼전 3번'),('삼전 3번','삼전 3번')):
                            page.locator('#listing-keyword').fill(query)
                            page.locator('#listing-keyword').press('Enter')
                            expect(page.locator('.listing-number')).to_have_text('매물번호 '+label)
                        page.goto(origin+'/listing-detail.html?id='+AD)
                        expect(page.locator('.listing-number')).to_have_text('매물번호 90000001 (직방과 같은 번호)')
                        page.evaluate("window.addEventListener('lottereal:open-inquiry', e => window.observedInquiry = e.detail)")
                        page.locator('[data-listing-chat-open]:visible').first.click()
                        self.assertEqual(page.evaluate('window.observedInquiry'),
                                         {'listingId': AD, 'listingTitle': '매물번호 90000001 / 시험 매물 0'})
                        fits()
                        page.goto(origin+'/jamsilsari/index.html')
                        expect(page.locator('.listing-number')).to_have_count(2)
                        expect(page.get_by_text('매물번호 90000001',exact=True)).to_be_visible()
                        for card in page.locator('#results .card').all():
                            number = card.locator('.listing-number')
                            expect(number).to_be_visible()
                            self.assertLess(float(number.evaluate('n => parseFloat(getComputedStyle(n).fontSize)')),
                                            float(card.locator('.price').evaluate('n => parseFloat(getComputedStyle(n).fontSize)')))
                            card.get_by_role('button',name='찜하기').click()
                        for query in ('삼전3','삼전 3번'):
                            page.locator('#complex-search').fill(query)
                            expect(page.get_by_role('option',name='매물번호 삼전 3번')).to_be_visible()
                        page.goto(origin+'/jamsilsari/me.html')
                        expect(page.locator('#favorites .listing-number')).to_have_count(2)
                        for button in page.locator('#favorites [data-compare]').all():
                            button.click()
                        comparison = page.get_by_role('region',name='고른 매물 비교 표')
                        expect(comparison.get_by_role('row',name='매물번호 90000001 삼전 3번')).to_be_visible()
                        fits()
                        page.goto(origin+'/jamsilsari/index.html')
                        fits()
                        page.locator('#complex-search').fill('90000001')
                        page.locator('#complex-search').press('Enter')
                        expect(page.locator('.listing-number')).to_have_text('매물번호 90000001 (직방과 같은 번호)')
                        fits()
                        page.get_by_role('link',name='글로 문의하기').click()
                        expect(page.locator('textarea[name=message]')).to_have_value('매물번호 90000001 매물에 대해 문의합니다.\n')
                        page.goto(origin+'/index.html')
                        receipts = page.locator('[data-receipt-list]')
                        expect(receipts.get_by_role('link',name='이 매물 보기')).to_have_attribute('href','listing-detail.html?id='+AD)
                        expect(receipts.get_by_text('매물번호 90000002')).to_be_visible()
                        expect(receipts.get_by_role('link',name='비슷한 매물 문의')).to_have_attribute('href','contact.html?source=zigbang&listing=90000002#inquiry-options')
                        page.evaluate("sessionStorage.setItem('legacy','1')")
                        page.goto(origin+'/listings.html')
                        expect(page.get_by_text('시험 매물 0',exact=True)).to_be_visible()
                        expect(page.locator('.listing-number')).to_have_count(0)
