"""Exercise the real dashboard with an isolated, synthetic backend."""
import os
from pathlib import Path
from time import monotonic
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

RPC = r'''
const fallbackRpc = client.rpc.bind(client);
const ad = (i, copy = false) => ({id:`ad-${i}${copy ? '-copy' : ''}`,source:'직방',
 source_ref:`fixture-${i}`,dong:i % 2 ? '삼전동' : '잠실동',lot:`9999-${9999-i}`,
 deal_type:i % 2 ? '매매' : '전세',price_text:'시험 5억',
 advertised_on:new Date(Date.UTC(2026,9,31-i-(copy?365:0))).toISOString().slice(0,10)});
const initial = Array.from({length:464},(_,i) => ({id:`group-${i}`,status:'waiting',
 candidates:i < 93 ? [ad(i),ad(i,true)] : [ad(i)]})).reverse();
const groups = JSON.parse(sessionStorage.getItem('deal-fixture') || JSON.stringify(initial));
const persist = () => sessionStorage.setItem('deal-fixture',JSON.stringify(groups));
globalThis.dealFixture = {groups,reads:0};
client.rpc = (name,args) => {
 if (name === 'pf_admin_deal_groups') {dealFixture.reads++;return {data:structuredClone(groups)};}
 const group = groups.find(g => g.id === args?.p_group_id);
 if (name === 'pf_admin_judge_deal') {
   dealFixture.last = args;
   if (dealFixture.race) {group.candidates.push({...ad(0),id:'ad-concurrent',advertised_on:'2026-11-01'});persist();dealFixture.race=false;}
   if (JSON.stringify([...args.p_candidate_ids].sort()) !== JSON.stringify(group.candidates.map(c=>c.id).sort())) return {error:{code:'LR691'}};
   if (args.p_deal_month > '2026-12-01') return {error:{code:'LR692'}};
   if (args.p_deal_month && args.p_deal_month < group.candidates.map(c=>c.advertised_on).sort()[0].slice(0,7)+'-01') return {error:{code:'LR693'}};
   Object.assign(group,{status:args.p_status,deal_month:args.p_deal_month,home_type:args.p_home_type,area_band:args.p_area_band});persist();return {data:null};
 }
 if (name === 'pf_admin_split_deal') {
   const index=group.candidates.findIndex(c=>c.id===args.p_candidate_id);
   groups.push({id:'group-split',status:'waiting',candidates:group.candidates.splice(index,1)});persist();return {data:'group-split'};
 }
 if (name === 'pf_admin_undo_deal') {group.status='waiting';persist();return {data:null};}
 return fallbackRpc(name,args);
};
'''


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium are required')
class AdminDealsBrowserTest(unittest.TestCase):
    def test_review_queue(self):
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
                    page.on('dialog',lambda dialog: dialog.accept())
                    page.set_default_timeout(6000)
                    started = monotonic()
                    page.goto('http://127.0.0.1/admin/dashboard.html#deals')
                    view = page.locator('#deals-section')
                    items = view.locator('.deal-item')
                    expect(items).to_have_count(50)
                    print(f'{width}px: first 50 of 464 groups / 557 ads in {(monotonic()-started)*1000:.0f} ms',flush=True)
                    self.assertEqual(page.evaluate('dealFixture.groups.reduce((n,g)=>n+g.candidates.length,0)'),557)
                    expect(items.first).to_contain_text('잠실동 9999-9999')
                    expect(view.get_by_text('모두 볼 필요는 없습니다. 기억나는 것만 고르세요.')).to_be_visible()
                    expect(view.locator('progress,textarea')).to_have_count(0)
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 0건')
                    menu = page.locator('a[href="#deals"]').first
                    expect(menu).to_have_text('중개한 집 고르기')
                    self.assertEqual(menu.evaluate("e => e.previousElementSibling?.getAttribute('href') || e.parentElement?.previousElementSibling?.querySelector('a')?.getAttribute('href')"),'#pf-requests')
                    if font:
                        self.assertTrue(page.evaluate("async () => (await document.fonts.load('16px CaptureKorean','한글')).length > 0"))
                    self.assertTrue(page.evaluate('document.documentElement.scrollWidth === innerWidth'))
                    if capture:
                        page.screenshot(path=Path(capture)/f'{width}-list.png')
                    view.get_by_role('button',name='더 보기').click()
                    expect(items).to_have_count(100)
                    view.get_by_label('동',exact=True).select_option('잠실동')
                    view.get_by_label('광고 연도').select_option('2026')
                    view.get_by_label('거래 종류').select_option('전세')
                    view.get_by_label('지번 검색').fill('９９９９ - ９９９９')
                    expect(items).to_have_count(1)
                    pick = items.first.get_by_role('button',name='우리가 중개했어요')
                    pick.focus(); page.keyboard.press('Enter')
                    month = view.get_by_label('거래한 달')
                    expect(month).to_have_value('')
                    expect(view.get_by_text('광고 2건을 같은 거래로 봅니다')).to_be_visible()
                    if capture:
                        items.first.evaluate("node => node.scrollIntoView({block:'center'})")
                        page.screenshot(path=Path(capture)/f'{width}-inline.png')
                    view.get_by_label('집 종류').select_option('빌라')
                    save = view.get_by_role('button',name='저장',exact=True)
                    month.fill('2027-01'); save.click()
                    expect(view.get_by_role('alert')).to_contain_text('이번 달보다 뒤일 수 없습니다')
                    month.fill('2025-01'); save.click()
                    expect(view.get_by_role('alert')).to_contain_text('첫 광고가 올라온 달보다 앞일 수 없습니다')
                    month.fill('2026-10')
                    page.evaluate('dealFixture.race=true'); save.click()
                    expect(view.get_by_role('status')).to_have_text('다른 직원이 이 묶음을 바꿨습니다. 다시 확인해 주세요.')
                    self.assertEqual(page.evaluate('dealFixture.reads'),2)
                    pick.click()
                    expect(view.get_by_text('광고 3건을 같은 거래로 봅니다')).to_be_visible()
                    view.get_by_role('button',name='따로 거래한 건이에요').first.click()
                    expect(view.get_by_role('status')).to_have_text('광고를 따로 나눴습니다.')
                    original = items.filter(has=page.locator('time[datetime="2026-10-31"]'))
                    original.get_by_role('button',name='우리가 중개했어요').click()
                    month.fill('2026-10'); view.get_by_label('집 종류').select_option('빌라'); save.click()
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 1건')
                    self.assertEqual(page.evaluate('dealFixture.last.p_candidate_ids'),['ad-0','ad-0-copy'])
                    self.assertIsNone(page.evaluate('dealFixture.last.p_area_band'))
                    page.reload()
                    view.get_by_role('button',name='우리가 중개한 집',exact=True).click()
                    preview = view.get_by_role('list',name='손님 화면 미리 보기')
                    expect(preview).to_contain_text('2026년 10월 계약')
                    expect(preview).not_to_contain_text('9999')
                    if capture:
                        page.screenshot(path=Path(capture)/f'{width}-selected.png')
                    view.get_by_role('button',name='되돌리기').click()
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 0건')
                    view.get_by_role('button',name='고를 집',exact=True).click()
                    items.first.get_by_role('button',name='아니에요',exact=True).click()
                    expect(view.get_by_role('status')).to_have_text('중개하지 않은 거래로 저장했습니다.')
                    page.reload()
                    view.get_by_role('button',name='아니에요로 고른 집').click()
                    view.get_by_role('button',name='되돌리기').click()
                    expect(view.get_by_role('status')).to_have_text('확인 결과를 되돌렸습니다.')
                    expect(items).to_have_count(0)
