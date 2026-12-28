"""Run the real administrator UI against fabricated data, without network access."""
import json
from pathlib import Path
import tempfile
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, sync_playwright, PUBLIC
from tests.test_zigbang_listing_import import listing, TODAY
from scripts.zigbang_listing_import import convert_rows

BASE = 'http://127.0.0.1'
RPC_FIXTURE = '''
const imports = [];
const originalRpc = client.rpc.bind(client);
globalThis.importFixture = {imports,failLink:true};
client.rpc = (name,args) => {
  if (name === 'admin_import_listings') {
    const result = {inserted:0,updated:0,skipped:0};
    for (const row of args.p_rows) {
      const old = imports.find(item => item.source_ref === row.source_ref);
      if (!old) { imports.push({...row,id:crypto.randomUUID(),status:'waiting'}); result.inserted++; }
      else if (old.status === 'waiting') { Object.assign(old,row); result.updated++; }
      else result.skipped++;
    }
    return {data:result};
  }
  if (name === 'admin_list_imported_listings') {
    const {p_status,p_limit,p_offset} = args;
    const found = imports.filter(row => !p_status || row.status === p_status);
    return {data:{rows:structuredClone(found.slice(p_offset,p_offset+p_limit)),total:found.length}};
  }
  if (name === 'admin_set_imported_listing') {
    const {p_id,p_status,p_listing_id} = args;
    const row = imports.find(row => row.id === p_id);
    if (row.status === 'posted') return {error:{code:'LR067',message:'IMPORT_ALREADY_POSTED'}};
    if (p_status === 'posted' && globalThis.importFixture.failLink) {
      globalThis.importFixture.failLink = false;
      return {error:{message:'fixture link failed'}};
    }
    if (p_status === 'posted' && !publications.some(row => row.listing_id === p_listing_id)) throw new Error('published first');
    Object.assign(row,{status:p_status,listing_id:p_listing_id});
    return {data:null};
  }
  return originalRpc(name,args);
};
'''


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium are required')
class ImportedListingsBrowserTests(unittest.TestCase):
    def test_import_review_and_post_at_three_widths(self):
        with tempfile.TemporaryDirectory(prefix='admin-import-browser-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for width in (360, 390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as context:
                        self.exercise(context)

    def exercise(self,context):
        from playwright.sync_api import expect  # type: ignore[import-not-found]

        def serve(route):
            url = route.request.url
            if not url.startswith(BASE + '/'):
                return route.abort()
            path = urlsplit(url).path
            if path == '/js/services/authService.js':
                return route.fulfill(content_type='text/javascript',body="export * from '../config/supabaseConfig.js';")
            if path == '/js/config/supabaseConfig.js':
                fixture = Path(__file__).with_name('listing_dashboard_fixture.mjs').read_text()
                return route.fulfill(content_type='text/javascript',body=fixture + RPC_FIXTURE)
            asset = PUBLIC / path.lstrip('/')
            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                content_type = {'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8',
                                '.json':'application/json','.css':'text/css'}.get(asset.suffix)
                return route.fulfill(path=asset,content_type=content_type)
            return route.abort()

        context.route('**/*',serve)
        context.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = context.new_page()
        page.set_default_timeout(15000)
        errors = []
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(BASE + '/admin/dashboard.html#imported-listings')
        root = page.locator('#imported-listings-section')
        address = '가상예시동 98765-1'
        next_address = '가상예시동 98765-2'
        row = listing(addr=address,tx='전세',title='신축급 예시',desc='과장 없는 예시 설명',
                      approved='2015',park='1',units='8',move='즉시')
        next_row = listing(id='10000002',addr=next_address,tx='전세',title='다음 예시',desc='다음 합성 설명',
                           approved='2015',park='1',units='8',move='즉시')
        converted = convert_rows([row,next_row],today=TODAY)
        root.locator('input[type=file]').set_input_files({'name':'sample.json','mimeType':'application/json',
                                                         'buffer':json.dumps(converted).encode()})
        root.get_by_role('button',name='목록에 담기').click()
        expect(root.get_by_text('새로 담음 2건, 바뀜 0건, 건너뜀 0건')).to_be_visible()
        self.assertEqual(page.evaluate('listingFixture.rows.length'),0)
        self.geometry(page,root)
        page.evaluate("location.hash = '#dashboard'")
        task = page.locator('[data-admin-today] li').filter(has_text='확인 전인 가져온 매물')
        expect(task.get_by_role('status')).to_have_text('2건')
        task.get_by_role('link').click()
        root.get_by_role('button',name=address).click()
        expect(root.locator('.board-detail-table').get_by_text('301호',exact=True)).to_be_visible()
        expect(root.get_by_text('2건 중 0건 확인',exact=True)).to_be_visible()
        root.get_by_text('꼭 확인',exact=False).click()
        expect(root.get_by_text('장부와 다른 점: 2015년',exact=False)).to_be_visible()
        root.get_by_role('button',name='나중에 볼게요',exact=True).click()
        expect(root.get_by_role('heading',name=next_address,exact=True)).to_be_visible()
        expect(root.get_by_text('2건 중 1건 확인',exact=True)).to_be_visible()
        root.get_by_role('button',name='거래 끝났어요',exact=True).click()
        expect(root.get_by_role('button',name='다시 확인할게요')).to_be_visible()
        root.get_by_role('button',name='목록',exact=True).first.click()
        expect(root.get_by_role('heading',name='목록',exact=True)).to_be_visible()
        root.get_by_label('상태',exact=True).select_option('')
        root.get_by_role('button',name='검색',exact=True).click()
        root.get_by_role('button',name=address).click()
        root.get_by_role('button',name='다시 확인할게요').click()
        self.geometry(page,root)
        root.get_by_role('button',name='지금도 있어요').click()
        editor = root.locator('#unifiedListingEditor')
        field = lambda name: editor.locator(f'[name="{name}"]')
        button = lambda name: editor.get_by_role('button',name=name,exact=True)
        expect(field('address')).to_have_value(address)
        expect(field('approved_on')).to_have_value('')
        expect(field('title')).to_have_value('가상예시동 다세대주택 방 3개 전세')
        expect(field('description')).to_have_value('')
        expect(editor.locator('#propertyImages')).to_have_value('')
        expect(editor.locator('#imagePreview').locator('img')).to_have_count(0)
        expect(editor.locator('[data-import-review-note]').filter(has_text='2015년')).to_be_visible()
        expect(editor.locator('[name=listingChannel][value=jamsilsari]')).to_be_checked()
        self.geometry(page,root)
        field('title').fill('확인한 예시 집')
        field('approved_on').fill('2015-03-10')
        field('city').fill('서울')
        field('district').fill('송파구')
        editor.get_by_role('radio',name='세대당').check()
        button('3. 가격').click()
        expect(field('price')).to_have_value('19000')
        field('fee').fill('0')
        editor.get_by_role('radio',name='관리비 없음').check()
        button('5. 확인').click()
        expect(field('office_verified')).not_to_be_checked()
        expect(editor.get_by_role('radio',name='적은 가격 그대로 광고')).not_to_be_checked()
        editor.get_by_role('radio',name='지금 사는 세입자').check()
        editor.get_by_role('radio',name='가 봤어요',exact=True).check()
        field('tenant_method').select_option('assignment')
        expect(field('landlord_consent')).not_to_be_checked()
        field('landlord_consent').check()
        editor.get_by_role('radio',name='전화',exact=True).check()
        field('requested_on').fill('2026-12-28')
        editor.get_by_role('radio',name='적은 가격 그대로 광고').check()
        field('office_verified').check()
        button('잠실살이에 올리기').click()
        button('상태만 다시 바꾸기').click()
        expect(editor.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
        self.assertEqual(page.evaluate('listingFixture.publications.length'),1)
        self.assertEqual(page.evaluate('listingFixture.rows.length'),1)
        self.assertEqual(page.evaluate('importFixture.imports[0].status'),'posted')
        self.assertNotIn('301호',page.evaluate('JSON.stringify(listingFixture.publications)'))
        editor.locator('#propertyFormMessage').get_by_role('button',name='목록으로').click()
        expect(root.locator('.board-detail-table').get_by_text('올림',exact=True)).to_be_visible()
        expect(root.get_by_role('button',name='지금도 있어요')).to_have_count(0)
        root.get_by_role('button',name='목록',exact=True).first.click()
        root.get_by_role('button',name=next_address).click()
        undo = root.get_by_role('button',name='다시 확인할게요')
        expect(undo).to_be_visible()
        linked = '00000000-0000-4000-8000-000000000067'
        page.evaluate('id => Object.assign(importFixture.imports[1],{status:"posted",listing_id:id})',linked)
        undo.click()
        expect(root.get_by_text('다른 직원이 이미 올렸어요.',exact=True)).to_be_visible()
        expect(root.locator('.board-detail-table').get_by_text('올림',exact=True)).to_be_visible()
        expect(undo).to_have_count(0)
        self.assertEqual(page.evaluate('importFixture.imports[1].listing_id'),linked)
        self.assertEqual(errors,[])

    def geometry(self,page,root):
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        self.assertTrue(root.evaluate('e => e.scrollWidth <= e.clientWidth + 1'))
        buttons = root.locator('button:visible').evaluate_all('buttons => buttons.map(b => [b.textContent,b.getBoundingClientRect().height])')
        self.assertFalse([button for button in buttons if button[1] < 44],buttons)
