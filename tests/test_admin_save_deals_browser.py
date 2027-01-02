"""Exercise real save controls with a synthetic backend; block outside traffic."""
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC, expect, sync_playwright

FIXTURE = Path(__file__).with_name('listing_dashboard_fixture.mjs')
BACKEND = '''
const saves = globalThis.dealSaves = {calls:[],mode:'ok',delay:0,readError:false};
async function write(kind, apply) {
  saves.calls.push(kind);
  const {mode,delay} = saves;
  if (delay) await new Promise(resolve => setTimeout(resolve,delay));
  if (mode === 'error') return {error:{code:'23514',message:'가짜 서버 거절'}};
  const answer = await apply();
  if (mode === 'lost') return {error:{message:'가짜 응답 끊김'}};
  return answer;
}
const from = client.from.bind(client);
client.from = table => {
  const source = from(table);
  if (table !== 'property_listings') return source;
  return {
    select: () => saves.readError ? {eq: () => ({maybeSingle: () => ({error:{code:'08006'}})})} : source,
    insert: entries => ({select: () => write('insert',() => source.insert(entries).select())}),
    update: patch => ({eq: (key,id) => {
      const run = () => write('update',() => source.update(patch).eq(key,id));
      return {then: (resolve,reject) => run().then(resolve,reject), select: () => ({single:run})};
    }}),
  };
};
const rpc = client.rpc.bind(client);
client.rpc = (name,args,opts) => {
  const row = rows.find(row => row.id === args?.listing_id);
  if (name === 'admin_list_property_listings' && saves.readError) return {range: () => ({error:{code:'08006'}})};
  if (name === 'admin_set_listing_closed') return write(args.closed ? 'close' : 'reopen',() => {
    row.closed_at = args.closed ? new Date().toISOString() : null;
    return {data:true};
  });
  if (name === 'admin_confirm_listing_available') return write('confirm',() => {
    row.last_verified_at = new Date().toISOString(); return {data:true};
  });
  return rpc(name,args);
};
'''


def serve(route):
    url = route.request.url
    path = urlsplit(url).path
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    if path == '/js/services/authService.js':
        return route.fulfill(content_type='text/javascript', body="export * from '../config/supabaseConfig.js';")
    if path == '/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript', body=FIXTURE.read_text() + BACKEND)
    asset = PUBLIC / path.lstrip('/')
    if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
        return route.fulfill(path=asset, content_type={'.js':'text/javascript','.mjs':'text/javascript',
                             '.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css'}.get(asset.suffix))
    return route.abort()


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class SaveDealsBrowserTests(unittest.TestCase):
    def setUp(self):
        runtime = sync_playwright().start()
        self.addCleanup(runtime.stop)
        executable = os.environ.get('LOTTEREAL_E2E_CHROME')
        if not Path(executable or runtime.chromium.executable_path).is_file():
            self.skipTest('Chromium is required')
        self.browser = runtime.chromium.launch(executable_path=executable,args=['--no-sandbox'])
        self.addCleanup(self.browser.close)

    def page(self, context):
        context.route('**/*',serve)
        context.add_init_script('''globalThis.sharedListingFixture = {rows:['09','10'].map((id,i) => ({
          id:`00000000-0000-4000-8000-0000000000${id}`,title:`예시 사옥 ${i+1}`,
          address:'서울 송파구 삼전동 1',property_type:'매매',price:50000,currency:'KRW',images:[],
          closed_at:null,admin_deleted_at:null,last_verified_at:'2026-01-01T00:00:00Z'}))};''')
        page = context.new_page()
        page.set_default_timeout(5500)
        errors = []
        page.on('pageerror',lambda error: errors.append(str(error)))
        self.addCleanup(lambda: self.assertEqual(errors,[]))
        page.on('dialog',lambda dialog: dialog.accept())
        page.goto(f'{BASE}/admin/dashboard.html#properties')
        page.keyboard.press('Escape')
        page.get_by_role('tab',name='롯데부동산 사옥').click()
        return page

    def mode(self,page,mode='ok',delay=0):
        page.evaluate('([mode,delay]) => Object.assign(dealSaves,{mode,delay,calls:[]})',[mode,delay])

    def test_new_listing_retry(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                page.locator('.shared-admin-nav__add').click()
                editor = page.locator('#unifiedListingEditor')
                field = lambda name: editor.locator(f'[name="{name}"]')
                button = lambda name: editor.get_by_role('button',name=name,exact=True)
                field('pasteText').fill('엘스 전세 11억 전용 84㎡ 15층 남향 즉시입주 방 3개 욕실 2개 주차1대')
                button('읽어서 채우기').click()
                field('address').fill('서울 송파구 잠실동 1, 101동')
                field('total_floors').fill('30')
                field('approved_on').fill('2008-01-01')
                editor.get_by_role('radio',name='세대당').check()
                button('3. 가격').click()
                editor.get_by_role('radio',name='관리비 없음').check()
                button('5. 확인').click()
                editor.get_by_role('radio',name='지금 사는 세입자').check()
                field('tenant_method').select_option('assignment')
                editor.get_by_role('radio',name='전화',exact=True).check()
                editor.get_by_role('radio',name='적은 가격 그대로 광고').check()
                field('office_verified').check()
                field('landlord_consent').check()
                save = button('잠실살이에 올리기')
                self.mode(page,'error',2000)
                save.dblclick()
                save.press('Enter')
                expect(editor.locator('#propertyFormMessage')).to_contain_text('다시')
                expect(field('price')).to_have_value('110000')
                self.assertEqual(page.evaluate('dealSaves.calls'),['insert'])
                self.mode(page,'lost',2000)
                save.click()
                page.wait_for_function('() => dealSaves.calls.length === 1')
                page.evaluate('dealSaves.readError = true')
                expect(editor.locator('#propertyFormMessage')).to_contain_text('확인하지 못했습니다')
                page.evaluate('dealSaves.readError = false')
                save.click()
                expect(editor.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
                self.assertEqual(page.evaluate('dealSaves.calls'),['insert'])
                self.assertEqual(page.evaluate('listingFixture.rows.length'),3)

    def test_quick_price(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                first = page.locator('[data-admin-listings] > li').filter(has_text='예시 사옥 1')
                def open_price():
                    first.get_by_text('더보기',exact=True).click()
                    first.get_by_role('button',name='가격 바꾸기').click()
                open_price()
                dialog = page.get_by_role('dialog',name='가격 바꾸기')
                field = dialog.locator('input')
                save = dialog.get_by_role('button',name='가격 저장')
                field.fill('51000')
                self.mode(page,'error',2000)
                save.dblclick()
                field.press('Enter')
                expect(dialog.get_by_role('alert')).to_be_visible()
                expect(field).to_have_value('51000')
                self.assertEqual(page.evaluate('dealSaves.calls'),['update'])
                expect(save).to_be_enabled()
                self.mode(page)
                save.click()
                expect(dialog).to_have_count(0)
                self.assertEqual(page.evaluate('dealSaves.calls'),['update'])
                self.assertEqual(page.evaluate('listingFixture.rows[0].price'),51000)

                open_price()
                field.fill('52000')
                self.mode(page,'lost',2000)
                save.click()
                page.wait_for_function('() => dealSaves.calls.length === 1')
                page.evaluate('dealSaves.readError = true')
                expect(dialog.get_by_role('alert')).to_be_visible()
                page.evaluate('dealSaves.readError = false')
                save.click()
                expect(dialog).to_have_count(0)
                self.assertEqual(page.evaluate('listingFixture.rows[0].price'),52000)
                self.assertEqual(page.evaluate('dealSaves.calls'),['update'])

                open_price()
                field.fill('53000')
                self.mode(page,delay=2000)
                save.click()
                page.wait_for_function('() => dealSaves.calls.length === 1')
                page.keyboard.press('Escape')
                page.locator('.shared-admin-nav__area[data-area="dashboard"]').click()
                page.wait_for_function('() => listingFixture.rows[0].price === 53000')
                expect(page.locator('#properties-section')).to_be_hidden()
                expect(page.locator('#dashboard-section')).to_be_visible()

    def test_editor_close_retry_reads_result_first(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                card = page.locator('[data-admin-listings] > li').filter(has_text='예시 사옥 1')
                card.get_by_text('더보기',exact=True).click()
                card.locator('[data-edit]').click()
                editor = page.locator('#unifiedListingEditor')
                editor.get_by_role('button',name='5. 확인',exact=True).click()
                close = editor.locator('[data-editor-close]')
                message = editor.locator('#propertyFormMessage')
                self.mode(page,'error',2000)
                close.dblclick()
                page.keyboard.press('Enter')
                expect(message).to_contain_text('다시')
                self.assertEqual(page.evaluate('dealSaves.calls'),['close'])
                self.assertIsNone(page.evaluate('listingFixture.rows[0].closed_at'))
                self.mode(page,'lost',2000)
                close.click()
                page.wait_for_function('() => dealSaves.calls.length === 1')
                page.evaluate('dealSaves.readError = true')
                expect(message).to_contain_text('확인하지 못했습니다')
                page.evaluate('dealSaves.readError = false')
                close.click()
                expect(editor).to_be_hidden()
                self.assertEqual(page.evaluate('dealSaves.calls'),['close'])

    def test_editor_close_does_not_close_next_listing(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                cards = page.locator('[data-admin-listings] > li')
                def edit(number):
                    card = cards.filter(has_text=f'예시 사옥 {number}')
                    card.get_by_text('더보기',exact=True).click()
                    card.locator('[data-edit]').click()
                edit(1)
                editor = page.locator('#unifiedListingEditor')
                editor.get_by_role('button',name='5. 확인',exact=True).click()
                self.mode(page,delay=2000)
                editor.locator('[data-editor-close]').click()
                page.wait_for_function('() => dealSaves.calls.length === 1')
                page.keyboard.press('Escape')
                edit(2)
                page.wait_for_function('() => listingFixture.rows[0].closed_at !== null')
                expect(editor).to_be_visible()
                expect(editor.locator('[name=title]')).to_have_value('예시 사옥 2')
                self.assertEqual(page.evaluate('dealSaves.calls'),['close'])
