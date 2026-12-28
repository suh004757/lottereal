"""Exercise the past-ad visibility UI with a synthetic browser backend."""
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

RPC = r'''
const fallbackRpc = client.rpc.bind(client);
const ad = i => ({id:`ad-${i}`,source:'직방',source_ref:`fixture-${i}`,
 dong:i % 2 ? '삼전동' : '잠실동',lot:`9999-${String(9999-i).padStart(4,'0')}`,
 deal_type:i % 2 ? '매매' : '전세',price_text:`시험 ${i+1}억`,
 advertised_on:new Date(Date.UTC(2026,10,30-i)).toISOString().slice(0,10)});
const initial = Array.from({length:106},(_,i) => ({id:`group-${i}`,status:i < 3 ? 'not_ours' : 'visible',
 hidden:i === 3 ? false : undefined,active_excluded:i === 4,visibility_version:`version-${i}`,
 candidates:i === 5 ? [ad(i),{...ad(i),id:`ad-${i}-old`,advertised_on:'2025-10-01'}] : [ad(i)]}));
const groups = JSON.parse(sessionStorage.getItem('past-ad-fixture') || JSON.stringify(initial));
const persist = () => sessionStorage.setItem('past-ad-fixture',JSON.stringify(groups));
globalThis.pastAdFixture = {groups,reads:0};
client.rpc = (name,args) => {
 if (name === 'pf_admin_past_ads') {pastAdFixture.reads++;return {data:structuredClone(groups)};}
 if (name === 'pf_admin_set_past_ad_hidden') {
   pastAdFixture.last = structuredClone(args);
   const group = groups.find(row => row.id === args.p_group_id);
   if (pastAdFixture.race) {group.visibility_version += '-new';persist();pastAdFixture.race=false;return {error:{code:'LR691'}};}
   if (!group || group.visibility_version !== args.p_visibility_version) return {error:{code:'LR691'}};
   group.hidden=args.p_hidden;group.status=args.p_hidden?'not_ours':'visible';group.visibility_version += '-next';persist();return {data:null};
 }
 return fallbackRpc(name,args);
};
'''


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium are required')
class AdminDealsBrowserTest(unittest.TestCase):
    def test_past_ads_hide_unhide_and_responsive_layout(self):
        from playwright.sync_api import expect
        fixture = Path(__file__).with_name('listing_dashboard_fixture.mjs').read_text() + RPC
        capture = os.environ.get('DEALS_CAPTURE_DIR')
        font = os.environ.get('DEALS_CAPTURE_FONT')
        if capture:
            Path(capture).mkdir(parents=True, exist_ok=True)
        with sync_playwright() as runtime, runtime.chromium.launch(executable_path=CHROME, args=['--disable-gpu']) as browser:
            for width in (360, 390, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':920}) as context:
                    def serve(route):
                        url = urlsplit(route.request.url)
                        if url.hostname != '127.0.0.1':
                            return route.fulfill(status=204)
                        if url.path == '/js/services/authService.js':
                            return route.fulfill(content_type='text/javascript',body="export * from '../config/supabaseConfig.js';")
                        if url.path == '/js/config/supabaseConfig.js':
                            return route.fulfill(content_type='text/javascript',body=fixture)
                        if url.path == '/fixture-font.ttf' and font:
                            return route.fulfill(path=font,content_type='font/ttf')
                        if url.path == '/css/admin-deals.css' and font:
                            css = (PUBLIC / 'css/admin-deals.css').read_text()
                            return route.fulfill(content_type='text/css',body=css + "\n@font-face{font-family:CaptureKorean;src:url(/fixture-font.ttf)} body,body *{font-family:CaptureKorean,sans-serif!important}")
                        asset = (PUBLIC / url.path.lstrip('/')).resolve()
                        if asset.is_file() and asset.is_relative_to(PUBLIC):
                            return route.fulfill(path=asset,content_type='text/javascript' if asset.suffix in ('.js','.mjs') else None)
                        return route.fulfill(status=404)

                    context.route('**/*',serve)
                    context.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
                    page = context.new_page()
                    page.set_default_timeout(7000)
                    page.goto('http://127.0.0.1/admin/dashboard.html#deals')
                    view = page.locator('#deals-section')
                    items = view.locator('.deal-item')

                    expect(view.get_by_role('heading',name='광고했던 매물')).to_be_visible()
                    expect(view.get_by_text('직방에서 광고가 끝난 매물입니다. 손님에게는 동, 거래 형태, 광고한 달만 보입니다.')).to_be_visible()
                    expect(page.locator('a[href="#deals"]').first).to_have_text('광고했던 매물')
                    expect(items).to_have_count(50)
                    expect(view.locator('[data-deal-count]')).to_have_text('보이는 매물 103건 · 숨긴 매물 3건')
                    expect(view.get_by_text('지금 올릴 수 있는 매물이라 손님에게 보이지 않습니다',exact=True)).to_be_visible()
                    expect(items.first.locator('.deal-public-summary')).to_contain_text('손님에게 보이는 정보')
                    self.assertNotIn('9999-',items.first.locator('.deal-public-summary').inner_text())
                    self.assertTrue(page.evaluate('document.documentElement.scrollWidth === innerWidth'))
                    if font:
                        self.assertTrue(page.evaluate("async () => (await document.fonts.load('16px CaptureKorean','한글')).length > 0"))
                    if capture:
                        page.screenshot(path=Path(capture)/f'{width}-past-ads.png',full_page=True)

                    view.get_by_role('button',name='더 보기').click()
                    expect(items).to_have_count(100)
                    view.get_by_label('동',exact=True).select_option('잠실동')
                    view.get_by_label('광고 연도').select_option('2026')
                    view.get_by_label('거래 종류').select_option('전세')
                    view.get_by_label('매물 검색').fill('９９９９ - ９９９５')
                    expect(items).to_have_count(1)

                    hide = items.first.get_by_role('button',name='숨기기')
                    hide.click()
                    expect(view.get_by_role('status')).to_have_text('손님에게 보이지 않도록 숨겼습니다.')
                    self.assertEqual(page.evaluate('pastAdFixture.last'),{
                        'p_group_id':'group-4','p_hidden':True,'p_visibility_version':'version-4'
                    })
                    expect(items).to_have_count(0)
                    expect(view.locator('[data-deal-count]')).to_have_text('보이는 매물 102건 · 숨긴 매물 4건')

                    view.get_by_role('button',name='숨긴 매물').click()
                    expect(items).to_have_count(1)
                    items.first.get_by_role('button',name='다시 보이기').click()
                    expect(view.get_by_role('status')).to_have_text('숨김을 해제했습니다.')
                    expect(items).to_have_count(0)

                    view.get_by_role('button',name='보이는 매물').click()
                    expect(items).to_have_count(1)
                    page.evaluate('pastAdFixture.race=true')
                    items.first.get_by_role('button',name='숨기기').click()
                    expect(view.get_by_role('status')).to_have_text('다른 직원이 이 매물을 바꿨습니다. 최신 목록을 다시 불러왔습니다.')
                    self.assertGreaterEqual(page.evaluate('pastAdFixture.reads'),4)
                    expect(items).to_have_count(1)


if __name__ == '__main__':
    unittest.main()
