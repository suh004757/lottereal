"""Run the real administrator UI against fabricated data, without network access."""
from base64 import b64decode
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
const imports = globalThis.opener?.importFixture?.imports ?? [];
const originalRpc = client.rpc.bind(client);
const originalFrom = client.from.bind(client);
globalThis.importFixture = {imports,failLink:true,failPublication:false,insertIds:[]};
client.functions = {invoke: async () => ({data:{buildings:[{mainUse:'다세대주택',aboveFloors:6,approvalDate:'2015-03-10',parking:5}],selected:0,units:[{floor:3,area:41.25}]}})};
client.storage = {from:() => ({
  upload:async () => {
    if (!importFixture.failPhoto) return {data:true};
    importFixture.failPhoto = false;
    return {error:{message:'fixture upload failed'}};
  },
  getPublicUrl:() => ({data:{publicUrl:'/img/bg-img/slide1.jpg'}}),
})};
client.from = (table) => {
  const query = originalFrom(table);
  if (table !== 'property_listings') return query;
  return new Proxy({}, {get(_,key) {
    if (key === 'upsert') throw new Error('import must insert, not upsert');
    if (key !== 'insert') return query[key];
    return entries => {
      importFixture.insertIds.push(...entries.map(row => row.id));
      if (entries.some(row => rows.some(saved => saved.id === row.id))) {
        return {select:async () => ({data:null,error:{code:'23505',message:'duplicate id'}})};
      }
      if (importFixture.loseInsert) {
        importFixture.loseInsert = false;
        return {select:async () => { await query.insert(entries).select('id'); return {data:null,error:{message:'answer lost'}}; }};
      }
      return query.insert(entries);
    };
  }});
};
client.rpc = (name,args) => {
  if (name === 'admin_record_listing_verification' && importFixture.failPublication) {
    importFixture.failPublication = false;
    return {error:{message:'fixture publication failed'}};
  }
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
    const found = imports.filter(row => !p_status || (p_status === 'open_ad_due' ? row.open_ad_due : row.status === p_status));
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
  if (name === 'pf_admin_publish_imported_ad') {
    const row = imports.find(row => row.id === args.p_id);
    if (row.updated_at !== args.p_expected_updated_at) return {error:{code:'LR711'}};
    importFixture.openAd = args.p_facts;
    Object.assign(row,{status:'posted',listing_id:row.id,open_ad_stage:'ad_unconfirmed',open_ad_due:true});
    return {data:row.id};
  }
  if (name === 'admin_set_listing_closed') {
    const row = imports.find(row => row.listing_id === args.listing_id);
    Object.assign(row,{open_ad_stage:'withdrawn',open_ad_due:false});
    return {data:true};
  }
  return originalRpc(name,args);
};
'''


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium are required')
class ImportedListingsBrowserTests(unittest.TestCase):
    def test_open_ad_preview_and_close_at_three_widths(self):
        import os
        from playwright.sync_api import expect
        with tempfile.TemporaryDirectory(prefix='admin-open-ad-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for width in (360,390,1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as context:
                        self.bind_fixture(context)
                        page = context.new_page()
                        page.goto(BASE + '/admin/dashboard.html#imported-listings')
                        root = page.locator('#properties-section')
                        page.wait_for_function('window.importFixture != null')
                        page.evaluate('''() => importFixture.imports.push({id:crypto.randomUUID(),status:'waiting',
                            updated_at:'2026-12-29T01:00:00Z', unit_note:'703호',checks:[{field:'move_in',reason:'합성 예시'}],
                            facts:{address:'가상예시동 987-65',transaction_type:'전세',use:'다세대주택',deposit:23000,
                            area:77.77,floor:'7층',total_floors:'7층',move_in:'즉시',rooms:'방 2개',baths:1,
                            approved_on:'2010-01-01',parking:0,direction:'남향',direction_basis:'거실 기준',fee:120000,
                            description:'광고 원문 공개 금지'}})''')
                        root.get_by_role('button',name='다시 불러오기',exact=True).click()
                        root.get_by_role('button',name='광고 중인 그대로 올리기').click()
                        dialog = page.get_by_role('dialog')
                        confirm = dialog.get_by_role('button',name='이 내용으로 공개하기')
                        expect(confirm).to_be_visible()
                        expect(dialog.locator('.imported-ad-stage')).to_have_text('중개사 재확인 필요')
                        expect(dialog.get_by_role('row').filter(has_text='전용면적')).to_contain_text('41.25㎡')
                        expect(dialog.get_by_text('건축물대장 기준',exact=True)).to_have_count(0)
                        expect(dialog.get_by_role('row').filter(has_text='입주가능일')).to_contain_text('중개사 재확인 필요')
                        expect(dialog.get_by_text('77.77㎡',exact=True)).to_have_count(0)
                        expect(dialog.get_by_text('비목별 금액을 확인할 수 없음',exact=False)).to_be_visible()
                        self.assertTrue(dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1'))
                        expect(dialog.get_by_role('heading',name='손님 화면 미리 보기')).to_be_in_viewport()
                        if capture := os.environ.get('OPEN_AD_CAPTURE_DIR'):
                            if font := os.environ.get('OPEN_AD_CAPTURE_KOREAN_FONT'):
                                page.route(BASE + '/capture-korean.otf',lambda route: route.fulfill(path=font,content_type='font/otf'))
                                page.evaluate('''async () => {
                                  const korean = new FontFace('Capture Korean','url(/capture-korean.otf)');
                                  document.fonts.add(await korean.load());
                                  for (const node of document.querySelectorAll('body, body *'))
                                    node.style.fontFamily = 'Capture Korean, sans-serif';
                                }''')
                            page.screenshot(path=Path(capture) / f'admin-open-ad-{width}.png')
                        confirm.click()
                        expect(dialog.get_by_text('유효한 광고 끝나는 날을 확인해 주세요.',exact=False)).to_be_visible()
                        end = dialog.get_by_label('광고 끝나는 날')
                        date = end.get_attribute('min')
                        end.fill(date)
                        confirm.click()
                        expect(dialog).not_to_be_visible()
                        expect(root.get_by_role('button',name='거래 끝났어요',exact=True)).to_be_visible()
                        self.assertEqual(page.evaluate('importFixture.openAd.ad_ends_on'),date)
                        sent = page.evaluate('JSON.stringify(importFixture.openAd)')
                        for private in ('703호','77.77','광고 원문 공개 금지'):
                            self.assertNotIn(private,sent)
                        page.evaluate("location.hash = 'dashboard'")
                        task = page.get_by_role('listitem').filter(has_text='광고를 다시 확인할 매물')
                        expect(task.get_by_role('status')).to_have_text('1건')
                        task.get_by_role('link',name='확인하기').click()
                        expect(root.get_by_label('상태',exact=True)).to_have_value('open_ad_due')
                        root.get_by_role('button',name='거래 끝났어요',exact=True).click()
                        expect(root.get_by_text('거래가 끝난 매물을 내렸습니다.',exact=False)).to_be_visible()
                        expect(root.get_by_role('button',name='거래 끝났어요',exact=True)).to_have_count(0)

    def test_import_review_and_post_at_three_widths(self):
        with tempfile.TemporaryDirectory(prefix='admin-import-browser-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for width in (360, 390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as context:
                        self.exercise(context)

    def bind_fixture(self,context):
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
        context.add_init_script('globalThis.sharedListingFixture = globalThis.opener?.listingFixture')

    def test_every_check_opens_the_form_from_the_list_and_the_detail(self):
        from playwright.sync_api import expect
        # Real rows flag 세대수, 엘리베이터 and 설명, which have no box in the form.
        checks = [{'field':field,'reason':'합성 확인'} for field in
                  ('address','use','transaction_type','deposit','area','land_area','approved_on','move_in','floor','total_floors',
                   'rooms','baths','parking','households','elevator','direction','direction_basis','fee','options','title','description')]
        with tempfile.TemporaryDirectory(prefix='admin-import-checks-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for start in ('list','detail'):
                    with self.subTest(start=start), browser.new_context(viewport={'width':390,'height':900}) as context:
                        self.bind_fixture(context)
                        page = context.new_page()
                        errors = []
                        page.on('pageerror',lambda error: errors.append(str(error)))
                        page.goto(BASE + '/admin/dashboard.html#imported-listings')
                        page.wait_for_function('window.importFixture != null')
                        page.evaluate('''checks => importFixture.imports.push({id:crypto.randomUUID(),status:'waiting',
                            updated_at:'2026-12-29T01:00:00Z',unit_note:'703호',checks,
                            facts:{address:'가상예시동 987-65',transaction_type:'전세',use:'다세대주택',deposit:23000,area:41.25,
                            households:8,elevator:true,description:'합성 설명'}})''',checks)
                        root = page.locator('#properties-section')
                        root.get_by_role('button',name='다시 불러오기',exact=True).click()
                        if start == 'detail':
                            root.get_by_role('button',name='가상예시동 987-65').click()
                        root.get_by_role('button',name='지금도 있어요').click()
                        expect(root.locator('#unifiedListingEditor')).to_be_visible()
                        expect(root.locator('[data-import-review-summary]')).to_contain_text('세대수')
                        root.locator('#closeModal').click()
                        expect(root.locator('[data-imported-panel]')).to_be_visible()
                        self.assertEqual(errors,[])

    def test_waiting_ads_are_a_tab_inside_the_listings(self):
        import os
        from playwright.sync_api import expect
        with tempfile.TemporaryDirectory(prefix='admin-import-tab-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for width in (390,1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as context:
                        self.bind_fixture(context)
                        page = context.new_page()
                        errors = []
                        page.on('pageerror',lambda error: errors.append(str(error)))
                        page.goto(BASE + '/admin/dashboard.html#dashboard')
                        page.wait_for_function('window.importFixture != null')
                        root = page.locator('#properties-section')
                        tab = root.get_by_role('tab',name='올리기 전')
                        panel = root.locator('[data-imported-panel]')
                        page.evaluate("location.hash = 'properties'")
                        expect(root.get_by_role('tab',name='잠실살이')).to_be_visible()
                        expect(tab).to_have_count(0)
                        page.evaluate("""() => { for (const n of [1,2]) importFixture.imports.push({id:crypto.randomUUID(),
                            status:n === 1 ? 'waiting' : 'later',updated_at:'2026-12-29T01:00:00Z',checks:[],
                            facts:{address:`가상예시동 987-${n}`,transaction_type:'전세',deposit:23000}}); location.hash = 'dashboard'; }""")
                        page.evaluate("location.hash = 'properties'")
                        expect(tab).to_have_text('올리기 전 1')
                        expect(panel).to_be_hidden()
                        tab.click()
                        expect(panel.get_by_role('button',name='가상예시동 987-1')).to_be_visible()
                        expect(tab).to_have_attribute('aria-selected','true')
                        expect(root.locator('#listingSearch')).to_be_hidden()
                        if os.environ.get('OFFICE_CAPTURES'):
                            page.screenshot(path=f"{os.environ['OFFICE_CAPTURES']}/before{width}.png",full_page=True)
                        panel.get_by_role('button',name='가상예시동 987-1').click()
                        page.go_back()
                        expect(panel.get_by_role('heading',name='목록',exact=True)).to_be_visible()
                        root.get_by_role('tab',name='잠실살이').click()
                        expect(panel).to_be_hidden()
                        self.assertEqual(page.evaluate('location.hash'),'#properties')
                        root.locator('#listingSearch').fill('987-2')
                        root.get_by_role('button',name='올리기 전 매물에서 1건 보기').click()
                        expect(panel.get_by_role('button',name='가상예시동 987-2')).to_be_visible()
                        expect(panel.get_by_role('button',name='가상예시동 987-1')).to_have_count(0)
                        page.evaluate("location.hash = 'inquiries'")
                        page.evaluate("location.hash = 'properties'")
                        expect(panel).to_be_hidden()
                        expect(root.get_by_role('tab',name='잠실살이')).to_have_attribute('aria-selected','true')
                        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                        self.assertEqual(errors,[])

    def test_two_editors_publish_one_import_and_confirmed_insert_can_resume(self):
        self.two_editors(lost_answer=False)

    def test_saved_import_with_a_lost_answer_is_published_from_the_next_attempt(self):
        self.two_editors(lost_answer=True)

    def two_editors(self,lost_answer):
        from playwright.sync_api import expect

        with tempfile.TemporaryDirectory(prefix='admin-import-browser-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                    env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser, browser.new_context() as context:
                self.bind_fixture(context)
                first = context.new_page()
                address = '가상예시동 98765-1'
                url = BASE + '/admin/dashboard.html#imported-listings'
                first.goto(url)
                root = first.locator('#properties-section')
                draft = '{"existing":"synthetic draft"}'
                first.evaluate('(draft) => localStorage.setItem("admin-new-listing-v1",draft)',draft)
                converted = convert_rows([listing(addr=address,tx='전세',approved='2015',park='1',units='8',move='즉시')],today=TODAY)
                root.get_by_text('파일에서 불러오기').click()
                root.locator('#imported-listings-file').set_input_files({'name':'sample.json','mimeType':'application/json',
                                                                 'buffer':json.dumps(converted).encode()})
                root.get_by_role('button',name='목록에 담기').click()
                expect(root.get_by_text('새로 담음 1건, 바뀜 0건, 건너뜀 0건')).to_be_visible()
                with first.expect_popup() as opened:
                    first.evaluate('url => { window.open(url); }',url)
                second = opened.value
                import_id = first.evaluate('importFixture.imports[0].id')
                for page in (first,second):
                    panel = page.locator('#properties-section')
                    panel.get_by_role('button',name=address).click()
                    panel.get_by_role('button',name='지금도 있어요').click()
                    form = panel.locator('#unifiedListingEditor')
                    self.fill_post_form(form)
                    form.get_by_role('button',name='4. 사진',exact=True).click()
                    form.locator('#propertyImages').set_input_files({
                        'name':'pixel.png','mimeType':'image/png',
                        'buffer':b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII='),
                    })
                    expect(form.locator('#imagePreview img')).to_have_count(1)
                    form.get_by_role('button',name='5. 확인',exact=True).click()
                editor = root.locator('#unifiedListingEditor')
                if lost_answer:
                    first.evaluate('importFixture.loseInsert=true')
                    editor.get_by_role('button',name='잠실살이에 올리기',exact=True).click()
                    expect(editor.locator('#propertyFormMessage')).to_contain_text('저장 응답을 받지 못해')
                    self.assertEqual(first.evaluate('listingFixture.rows.map(row => row.id)'),[import_id])
                    self.assertEqual(first.evaluate('listingFixture.publications.length'),0)
                    second.evaluate('importFixture.failLink=false')
                    again = second.locator('#unifiedListingEditor')
                    again.get_by_role('button',name='잠실살이에 올리기',exact=True).click()
                    expect(again.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
                    self.assertEqual(first.evaluate('listingFixture.rows.map(row => row.id)'),[import_id])
                    self.assertEqual(first.evaluate('listingFixture.publications.map(row => row.listing_id)'),[import_id])
                    self.assertEqual(first.evaluate('importFixture.imports[0].status'),'posted')
                    return
                first.evaluate('importFixture.failLink=false; importFixture.failPublication=true; importFixture.failPhoto=true')
                submit = editor.get_by_role('button',name='잠실살이에 올리기',exact=True)
                submit.click()
                expect(editor.locator('#propertyFormMessage')).to_contain_text('이미지 업로드 실패')
                self.assertEqual(first.evaluate('importFixture.insertIds'),[])
                submit.click()
                retry = editor.get_by_role('button',name='다시 올리기',exact=True)
                expect(retry).to_be_visible()
                self.assertEqual(first.evaluate('listingFixture.rows.map(row => row.id)'),[import_id])
                self.assertEqual(first.evaluate('listingFixture.publications.length'),0)
                retry.click()
                expect(editor.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
                second.locator('#unifiedListingEditor').get_by_role('button',name='잠실살이에 올리기',exact=True).click()
                other = second.locator('#properties-section')
                expect(other.get_by_text('다른 직원이 이미 올렸어요.',exact=True)).to_be_visible()
                expect(other.locator('.board-detail-table').get_by_text('올림',exact=True)).to_be_visible()
                self.assertEqual(first.evaluate('importFixture.insertIds'),[import_id])
                self.assertEqual(second.evaluate('importFixture.insertIds'),[import_id])
                self.assertEqual(first.evaluate('listingFixture.publications.map(row => row.listing_id)'),[import_id])
                self.assertEqual(first.evaluate('listingFixture.rows.map(row => row.id)'),[import_id])
                self.assertEqual(first.evaluate('localStorage.getItem("admin-new-listing-v1")'),draft)

    def exercise(self,context):
        from playwright.sync_api import expect

        self.bind_fixture(context)
        page = context.new_page()
        page.set_default_timeout(15000)
        errors = []
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(BASE + '/admin/dashboard.html#imported-listings')
        root = page.locator('#properties-section')
        address = '가상예시동 98765-1'
        next_address = '가상예시동 98765-2'
        row = listing(addr=address,tx='전세',title='신축급 예시',desc='과장 없는 예시 설명',
                      approved='2015',park='1',units='8',move='즉시')
        next_row = listing(id='10000002',addr=next_address,tx='전세',title='다음 예시',desc='다음 합성 설명',
                           approved='2015',park='1',units='8',move='즉시')
        converted = convert_rows([row,next_row],today=TODAY)
        converted[1]['checks'] = []
        root.get_by_text('파일에서 불러오기').click()
        root.locator('#imported-listings-file').set_input_files({'name':'sample.json','mimeType':'application/json',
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
        expect(root.get_by_text('확인할 점: 2015년',exact=False)).to_be_visible()
        expect(root.locator('details.imported-fold[open] > summary')).to_contain_text('꼭 확인')
        expect(root.locator('details.imported-fold:not([open]) > summary',has_text='참고')).to_have_count(1)

        root.get_by_role('button',name='나중에 볼게요',exact=True).click()
        expect(root.get_by_role('heading',name=next_address,exact=True)).to_be_visible()
        expect(root.locator('details.imported-fold:not([open]) > summary',has_text='꼭 확인 0개')).to_have_count(1)
        expect(root.locator('details.imported-fold[open]')).to_have_count(0)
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
        self.geometry(page,root)
        self.fill_post_form(editor)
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

    def fill_post_form(self,editor):
        from playwright.sync_api import expect

        field = lambda name: editor.locator(f'[name="{name}"]')
        button = lambda name: editor.get_by_role('button',name=name,exact=True)
        field('approved_on').fill('2015-03-10')
        field('city').fill('서울')
        field('district').fill('송파구')
        editor.get_by_role('radio',name='세대당').check()
        button('3. 가격').click()
        expect(field('price')).to_have_value('19000')
        field('fee').fill('0')
        editor.get_by_role('radio',name='관리비 없음').check()
        button('4. 사진').click()
        field('title').fill('확인한 예시 집')
        button('5. 확인').click()
        expect(field('office_verified')).not_to_be_checked()
        expect(editor.get_by_role('radio',name='적은 가격 그대로 광고')).not_to_be_checked()
        editor.get_by_role('radio',name='지금 사는 세입자').check()
        expect(editor.locator('[data-confirmation-visit]')).to_be_hidden()
        field('tenant_method').select_option('assignment')
        expect(field('landlord_consent')).not_to_be_checked()
        field('landlord_consent').check()
        editor.get_by_role('radio',name='전화',exact=True).check()
        field('requested_on').fill('2026-12-28')
        editor.get_by_role('radio',name='적은 가격 그대로 광고').check()
        field('office_verified').check()

    def geometry(self,page,root):
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        self.assertTrue(root.evaluate('e => e.scrollWidth <= e.clientWidth + 1'))
        buttons = root.locator('button:visible').evaluate_all('buttons => buttons.map(b => [b.textContent,b.getBoundingClientRect().height])')
        self.assertFalse([button for button in buttons if button[1] < 44],buttons)
