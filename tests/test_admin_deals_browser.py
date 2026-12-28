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
const matching = (a,b) => a.dong === b.dong && a.lot === b.lot && a.deal_type === b.deal_type;
const sameIds = (group,args) => JSON.stringify([...args.p_candidate_ids].sort()) === JSON.stringify(group.candidates.map(c=>c.id).sort());
globalThis.dealFixture = {groups,reads:0};
client.rpc = (name,args) => {
 if (name === 'pf_admin_deal_groups') {dealFixture.reads++;return {data:structuredClone(groups.filter(g=>g.candidates.length))};}
 const group = groups.find(g => g.id === args?.p_group_id);
 if (name === 'pf_admin_judge_deal') {
   dealFixture.last = args;
   if (dealFixture.race) {group.candidates.push({...ad(0),id:'ad-concurrent',advertised_on:'2026-11-01'});persist();dealFixture.race=false;}
   if (!sameIds(group,args)) return {error:{code:'LR691'}};
   if (args.p_deal_month > '2026-12-01') return {error:{code:'LR692'}};
   if (args.p_deal_month && args.p_deal_month < group.candidates.map(c=>c.advertised_on).sort()[0].slice(0,7)+'-01') return {error:{code:'LR693'}};
   if (args.p_status === 'ours' && !args.p_confirm_separate && groups.some(g => g.status === 'ours' &&
       g.deal_month === args.p_deal_month && matching(g.candidates[0],group.candidates[0]))) return {error:{code:'LR695'}};
   Object.assign(group,{status:args.p_status,deal_month:args.p_deal_month,home_type:args.p_home_type,area_band:args.p_area_band,
     reviewed_at:'2026-12-01T12:00:00.123456+09:00'});persist();return {data:null};
 }
 if (name === 'pf_admin_split_deal') {
   const index=group.candidates.findIndex(c=>c.id===args.p_candidate_id);
   const id = `split-${args.p_candidate_id}`;
   groups.push({id,status:'waiting',candidates:group.candidates.splice(index,1)});persist();return {data:id};
 }
 if (name === 'pf_admin_link_deal') {
   dealFixture.lastLink = args;
   const target = groups.find(g => g.id === args.p_target_group_id);
   if (!sameIds(group,args)) return {error:{code:'LR691'}};
   if (target.reviewed_at !== args.p_target_reviewed_at) return {error:{code:'LR694'}};
   target.candidates.push(...group.candidates.splice(0));persist();return {data:null};
 }
 if (name === 'pf_admin_undo_deal') {
   dealFixture.lastUndo = args;
   if (dealFixture.undoRace) {group.reviewed_at='2026-12-01T12:00:00.123457+09:00';persist();dealFixture.undoRace=false;}
   if (group.reviewed_at !== args.p_reviewed_at || !sameIds(group,args)) return {error:{code:'LR694'}};
   group.status='waiting';group.reviewed_at=null;persist();return {data:null};
 }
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
                    dialogs = []
                    dismiss_separate = False

                    def confirm(dialog):
                        dialogs.append(dialog.message)
                        if dismiss_separate and '별도 계약' in dialog.message:
                            dialog.dismiss()
                        else:
                            dialog.accept()

                    page.on('dialog',confirm)
                    page.clock.set_fixed_time('2026-12-03T03:00:00Z')
                    page.set_default_timeout(6000)
                    started = monotonic()
                    page.goto('http://127.0.0.1/admin/dashboard.html#deals')
                    view = page.locator('#deals-section')
                    items = view.locator('.deal-item')
                    expect(items).to_have_count(50)
                    print(f'{width}px: first 50 of 464 groups / 557 ads in {(monotonic()-started)*1000:.0f} ms',flush=True)
                    self.assertEqual(page.evaluate('dealFixture.groups.reduce((n,g)=>n+g.candidates.length,0)'),557)
                    expect(items.first).to_contain_text('잠실동 9999-9999')
                    self.assertEqual(items.first.locator('.deal-lot').evaluate('e => e.getClientRects().length'),1)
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
                    year = view.get_by_label('거래 연도')
                    month = view.get_by_label('거래 월')
                    home = view.get_by_label('집 종류')
                    first_pick = items.first.get_by_role('button',name='우리가 중개했어요')
                    first_pick.click()
                    expect(year).to_have_value('')
                    expect(month).to_have_value('')
                    year.select_option('2025')
                    self.assertEqual(month.locator('option').evaluate_all('opts => opts.map(o=>o.value)'),['','10','11','12'])
                    year.select_option('2026')
                    month.select_option('10')
                    home.select_option('빌라')
                    items.nth(1).get_by_role('button',name='우리가 중개했어요').click()
                    expect(year).to_have_value('')
                    first_pick.click()
                    expect(year).to_have_value('2026')
                    expect(month).to_have_value('10')
                    expect(home).to_have_value('빌라')
                    view.get_by_label('동',exact=True).select_option('잠실동')
                    view.get_by_label('광고 연도').select_option('2026')
                    view.get_by_label('거래 종류').select_option('전세')
                    view.get_by_label('지번 검색').fill('９９９９ - ９９９９')
                    expect(items).to_have_count(1)
                    pick = items.first.get_by_role('button',name='우리가 중개했어요')
                    pick.focus(); page.keyboard.press('Enter')
                    expect(month).to_have_value('10')
                    expect(year.locator('option[value="2027"]')).to_have_count(0)
                    expect(view.get_by_text('광고 2건을 같은 거래로 봅니다')).to_be_visible()
                    if capture:
                        items.first.evaluate("node => node.scrollIntoView({block:'center'})")
                        page.screenshot(path=Path(capture)/f'{width}-inline.png')
                    save = view.get_by_role('button',name='저장',exact=True)
                    page.evaluate('dealFixture.race=true'); save.click()
                    expect(view.get_by_role('status')).to_have_text('다른 직원이 이 묶음을 바꿨습니다. 다시 확인해 주세요.')
                    self.assertEqual(page.evaluate('dealFixture.reads'),2)
                    pick.click()
                    expect(view.get_by_text('광고 3건을 같은 거래로 봅니다')).to_be_visible()
                    view.get_by_role('button',name='따로 거래한 건이에요').first.click()
                    expect(view.get_by_role('status')).to_have_text('광고를 따로 나눴습니다.')
                    original = items.filter(has=page.locator('time[datetime="2026-10-31"]'))
                    original.get_by_role('button',name='우리가 중개했어요').click()
                    expect(month).to_have_value('10'); expect(home).to_have_value('빌라'); save.click()
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 1건')
                    self.assertEqual(page.evaluate('dealFixture.last.p_candidate_ids'),['ad-0','ad-0-copy'])
                    self.assertIsNone(page.evaluate('dealFixture.last.p_area_band'))
                    page.reload()
                    view.get_by_role('button',name='우리가 중개한 집',exact=True).click()
                    preview = view.get_by_role('list',name='손님 화면 미리 보기')
                    expect(preview).to_contain_text('2026년 10월 계약')
                    expect(preview).not_to_contain_text('9999')
                    ratios = preview.evaluate('''node => {
                      const lum = color => color.match(/[0-9.]+/g).slice(0,3).map(Number).map(v=>v/255)
                        .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
                        .reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0);
                      const bg = lum(getComputedStyle(node).backgroundColor);
                      return [...node.querySelectorAll('h3,p,time')].map(el=>{
                        const fg = lum(getComputedStyle(el).color);
                        return (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05);
                      });
                    }''')
                    self.assertTrue(ratios and min(ratios) >= 4.5, ratios)
                    print(f'{width}px: preview contrast at least {min(ratios):.2f}:1',flush=True)
                    if capture:
                        page.screenshot(path=Path(capture)/f'{width}-selected.png')
                    # Re-advertisements of the chosen address; one is the same contract and one is not.
                    page.evaluate('''() => {
                      const groups = dealFixture.groups;
                      const ad = groups.find(g=>g.id==='group-0').candidates.find(c=>c.id==='ad-0');
                      for (const id of ['link','separate']) groups.push({id,status:'waiting',candidates:[{...ad,id,advertised_on:'2026-10-30'}]});
                      sessionStorage.setItem('deal-fixture',JSON.stringify(groups));
                    }''')
                    page.reload()
                    view.get_by_label('지번 검색').fill('9999-9999')
                    expect(view.get_by_text('같은 주소에서 이미 고른 집이 있습니다: 2026년 10월 계약').first).to_be_visible()
                    duplicate_rows = items.filter(has=page.locator('time[datetime="2026-10-30"]'))
                    duplicate_rows.first.get_by_role('button',name='같은 계약입니다').click()
                    expect(view.get_by_role('status')).to_have_text('기존 계약에 광고를 연결했습니다.')
                    expect(duplicate_rows).to_have_count(1)
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 1건')
                    self.assertEqual(page.evaluate('dealFixture.lastLink.p_target_reviewed_at'),'2026-12-01T12:00:00.123456+09:00')
                    self.assertEqual(page.evaluate("dealFixture.groups.find(g=>g.id==='link').candidates.length"),0)
                    duplicate_rows.get_by_role('button',name='우리가 중개했어요').click()
                    year.select_option('2026')
                    self.assertEqual(month.locator('option').evaluate_all('opts => opts.map(o=>o.value)'),['','10','11','12'])
                    month.select_option('10'); home.select_option('빌라')
                    dismiss_separate = True
                    save.click()
                    self.assertIn('별도 계약',dialogs[-1])
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 1건')
                    dismiss_separate = False
                    save.click()
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 2건')
                    self.assertTrue(page.evaluate('dealFixture.last.p_confirm_separate'))
                    view.get_by_role('button',name='우리가 중개한 집',exact=True).click()
                    original = items.filter(has=page.locator('time[datetime="2026-10-31"]'))
                    page.evaluate('dealFixture.undoRace=true')
                    original.get_by_role('button',name='되돌리기').click()
                    expect(view.get_by_role('status')).to_have_text('다른 직원이 이 결과를 바꿨습니다. 다시 확인해 주세요.')
                    self.assertEqual(page.evaluate('dealFixture.lastUndo.p_reviewed_at'),'2026-12-01T12:00:00.123456+09:00')
                    original.get_by_role('button',name='되돌리기').click()
                    expect(view.locator('[data-deal-count]')).to_have_text('고른 집 1건')
                    self.assertEqual(page.evaluate('dealFixture.lastUndo.p_reviewed_at'),'2026-12-01T12:00:00.123457+09:00')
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
