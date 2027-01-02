"""Exercise the real photo editor with only a fake listing and fake storage."""
import base64
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, expect, sync_playwright
from tests.test_admin_save_deals_browser import FIXTURE, serve as serve_deals

CHROME = os.environ.get('LOTTEREAL_E2E_CHROME', '')
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB0sAAAAASUVORK5CYII=')
A, B, C = (f'{BASE}/fake-photos/{name}.png' for name in ('a', 'b', 'c'))
BACKEND = '''
const photos = globalThis.photoWrites = {calls:[],done:0,stored:{},mode:'ok',target:'',delay:0,failRead:false,reads:0};
const cut = () => ({error:{message:'Failed to fetch'}});
async function write(kind, key, value, apply) {
  photos.calls.push({kind,key,value});
  const mode = photos.target === kind || photos.target === value ? photos.mode : 'ok';
  const delay = !photos.target || photos.target === kind ? photos.delay : 0;
  if (delay) await new Promise(resolve => setTimeout(resolve,delay));
  photos.done++;
  if (mode === 'reject') return {error:{code:'23514',message:'가짜 서버 거절'}};
  if (mode === 'offline') return cut();
  const result = apply();
  return mode === 'lost' ? cut() : result;
}
client.storage = {from: () => ({
  upload: (key, file) => write('upload',key,file.name,() => {
    photos.stored[key] = file.name;
    return {data:{path:key}};
  }),
  getPublicUrl: key => ({data:{publicUrl:`${location.origin}/fake-photos/${key}`}}),
})};
const from = client.from.bind(client);
client.from = table => {
  const source = from(table);
  if (table !== 'property_listings') return source;
  return {
    select: (...args) => ({eq: (key,id) => ({maybeSingle: () => {
      photos.reads++;
      return photos.failRead ? cut() : source.select(...args).eq(key,id).maybeSingle();
    }})}),
    update: patch => ({eq: (key,id) => ({select: () => ({single: () =>
      write('update',id,patch.images,() => source.update(patch).eq(key,id).select().single())})})}),
  };
};
'''


def serve(route):
    url = route.request.url
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    path = urlsplit(url).path
    if path == '/js/config/appConfig.js':
        return route.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};")
    if path == '/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript', body=FIXTURE.read_text() + '\n' + BACKEND)
    if path.startswith('/fake-photos/'):
        return route.fulfill(content_type='image/png', body=PNG)
    return serve_deals(route)


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium is required')
class SavePhotosBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME, args=[
            '--no-sandbox', '--disable-background-networking', '--no-proxy-server',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        ])
        cls.addClassCleanup(cls.browser.close)

    def open(self, context, duplicate=False):
        context.route('**/*', serve)
        context.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        context.add_init_script(f'''globalThis.sharedListingFixture = {{rows:['09','10'].map((id,i) => ({{
          id:`00000000-0000-4000-8000-0000000000${{id}}`,title:`예시 사옥 ${{i+1}}`,
          address:`서울 송파구 삼전동 ${{i+1}}`,property_type:'매매',price:50000,currency:'KRW',
          images:i ? ['{C}'] : ['{A}', '{A if duplicate else B}', '{C}'],
          closed_at:null,admin_deleted_at:null,last_verified_at:'2026-01-01T00:00:00Z'}}))}};''')
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('dialog', lambda dialog: dialog.accept())
        page.goto(f'{BASE}/admin/dashboard.html#properties', wait_until='domcontentloaded')
        page.get_by_role('tab', name='롯데부동산 사옥').click()
        self.edit(page, 1)
        return page

    def context(self, width):
        return self.browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block')

    @staticmethod
    def edit(page, number):
        card = page.locator('[data-admin-listings] > li').filter(has_text=f'예시 사옥 {number}')
        card.get_by_text('더보기', exact=True).click()
        card.locator('[data-edit]').click()
        page.get_by_role('button', name='4. 사진', exact=True).click()

    @staticmethod
    def pictures(page):
        return page.locator('#imagePreview .listing-photo-item')

    def pick(self, page, *names, valid=True):
        original = self.pictures(page).count()
        before = self.calls(page)
        with page.expect_file_chooser() as choice:
            page.locator('[data-listing-image-picker]').click()
        choice.value.set_files([{'name': f'{name}.png', 'mimeType': 'image/png',
                                 'buffer': PNG if valid or name != 'bad' else b'not an image'} for name in names])
        expect(self.pictures(page)).to_have_count(original + sum(valid or name != 'bad' for name in names))
        expect(page.locator('#propertyImages')).to_be_enabled()
        self.assertEqual(self.calls(page), before)

    @staticmethod
    def calls(page):
        return page.evaluate('photoWrites.calls.map(({kind,value})=>kind === "upload" ? value : kind)')

    @staticmethod
    def mode(page, target='', mode='ok', delay=0, fail_read=False):
        page.evaluate('([target,mode,delay,failRead])=>Object.assign(photoWrites,{target,mode,delay,failRead})',
                      [target, mode, delay, fail_read])

    @staticmethod
    def save_button(page):
        page.get_by_role('button', name='5. 확인', exact=True).click()
        return page.get_by_role('button', name='수정한 내용 저장', exact=True)

    @staticmethod
    def stored_row(page, index=0):
        return page.evaluate('index=>listingFixture.rows[index].images', index)

    def test_delete_one_copy_of_a_repeated_photo(self):
        for width in (390, 1280):
            with self.subTest(width=width), self.context(width) as context:
                page = self.open(context, duplicate=True)
                photos = self.pictures(page)
                expect(photos).to_have_count(3)
                photos.nth(1).get_by_role('button', name='삭제').click()
                expect(photos).to_have_count(2)
                expect(photos.first.locator('img')).to_have_attribute('src', A)
                expect(photos.nth(1).locator('img')).to_have_attribute('src', C)
                self.assertEqual(self.calls(page), [])
                self.save_button(page).click()
                page.wait_for_function('photoWrites.done === 1')
                self.assertEqual(self.stored_row(page), [A, C])

    def test_order_cover_delete_and_save_twice_during_delay(self):
        for width in (390, 1280):
            with self.subTest(width=width), self.context(width) as context:
                page = self.open(context)
                photos = self.pictures(page)
                photos.nth(1).get_by_role('button', name='앞으로').press('Enter')
                photos.first.get_by_role('button', name='뒤로').click()
                photos.nth(2).get_by_role('button', name='대표로').click()
                photos.nth(2).get_by_role('button', name='삭제').click()
                expect(page.locator('[data-preview-photo] img')).to_have_attribute('src', C)
                self.pick(page, 'one')
                self.mode(page, delay=2000)
                save = self.save_button(page)
                save.dblclick()
                save.press('Enter')
                expect(save).to_be_disabled()
                expect(page.locator('#propertyFormMessage')).to_contain_text('수정한 내용을 저장했습니다.')
                self.assertEqual(self.calls(page), ['one.png', 'update'])
                actual = self.stored_row(page)
                self.assertEqual(actual[:2], [C, A])
                self.assertEqual(len(actual), 3)
                self.assertEqual(self.stored_row(page, 1), [C])

    def test_partial_upload_and_cut_line(self):
        for width in (390, 1280):
            for mode in ('reject', 'lost', 'offline'):
                with self.subTest(width=width, mode=mode), self.context(width) as context:
                    page = self.open(context)
                    self.pick(page, 'one', 'bad', 'two', valid=False)
                    message = page.locator('#propertyFormMessage')
                    expect(message).to_contain_text('넣지 못한 사진')
                    self.mode(page, 'two.png', mode)
                    save = self.save_button(page)
                    save.click()
                    expect(message).to_contain_text('이미지 업로드 실패 (2/2)')
                    expect(save).to_be_enabled()
                    expect(self.pictures(page)).to_have_count(5)
                    expect(page.locator('[name=title]')).to_have_value('예시 사옥 1')
                    self.assertEqual(self.calls(page), ['one.png', 'two.png'])
                    self.assertEqual(self.stored_row(page), [A, B, C])
                    self.mode(page)
                    save.click()
                    page.wait_for_function('photoWrites.done === 4')
                    writes = page.evaluate('Object.values(photoWrites.stored)')
                    self.assertEqual(self.calls(page), ['one.png', 'two.png', 'two.png', 'update'])
                    self.assertEqual(writes, ['one.png'] + (['two.png'] if mode == 'lost' else []) + ['two.png'])
                    linked = self.stored_row(page)
                    self.assertEqual(linked[:3], [A, B, C])
                    self.assertEqual(len(set(linked)), 5)
                    print('UPLOAD', width, mode, self.calls(page), writes, flush=True)

    def test_upload_succeeds_but_listing_update_response_is_cut(self):
        for width in (390, 1280):
            for mode, fail_read in (('reject', False), ('lost', False), ('offline', False), ('lost', True), ('offline', True)):
                with self.subTest(width=width, mode=mode, fail_read=fail_read), self.context(width) as context:
                    page = self.open(context)
                    page.locator('[name=title]').fill('사진과 함께 바꾼 이름')
                    self.pick(page, 'one')
                    self.mode(page, 'update', mode, fail_read=fail_read)
                    save = self.save_button(page)
                    save.click()
                    message = page.locator('#propertyFormMessage')
                    expect(message).to_contain_text('가짜 서버 거절' if mode == 'reject' else 'Failed to fetch')
                    expect(save).to_be_enabled()
                    expect(page.locator('[name=title]')).to_have_value('사진과 함께 바꾼 이름')
                    self.assertEqual(self.calls(page), ['one.png', 'update'])
                    self.assertEqual(len(self.stored_row(page)), 4 if mode == 'lost' else 3)
                    self.mode(page)
                    save.click()
                    page.wait_for_function('photoWrites.done === 3')
                    self.assertEqual(self.calls(page), ['one.png', 'update', 'update'])
                    self.assertEqual(page.evaluate('photoWrites.reads'), 0)
                    self.assertEqual(len(self.stored_row(page)), 4)
                    self.assertEqual(len(set(self.stored_row(page))), 4)
                    print('UPDATE', width, mode, fail_read, self.calls(page), 'readback=0', flush=True)

    def test_close_and_switch_menu_while_saving(self):
        for width in (390, 1280):
            for phase in ('upload', 'update'):
                with self.subTest(width=width, phase=phase), self.context(width) as context:
                    page = self.open(context)
                    self.pick(page, 'one')
                    self.mode(page, phase, delay=2000)
                    self.save_button(page).click()
                    self.assertIn('one.png' if phase == 'upload' else 'update', self.calls(page))
                    page.locator('#closeModal').click()
                    page.keyboard.press('Escape')
                    expect(page.locator('#unifiedListingEditor')).to_be_visible()
                    page.evaluate('location.hash="dashboard"')
                    expect(page.locator('#dashboard-section')).to_be_visible()
                    self.assertLess(page.evaluate('photoWrites.done'), 1 if phase == 'upload' else 2)
                    page.wait_for_timeout(2100)
                    expect(page.locator('#dashboard-section')).to_be_visible()
                    expect(page.locator('#unifiedListingEditor')).to_be_hidden()
                    self.assertEqual(self.calls(page), ['one.png', 'update'])
                    self.assertEqual(len(self.stored_row(page)), 4)
                    self.assertEqual(self.stored_row(page, 1), [C])
                    page.evaluate('location.hash="properties"')
                    expect(page.locator('#propertyFormMessage')).to_contain_text('수정한 내용을 저장했습니다.')
                    page.locator('#closeModal').click()
                    page.get_by_role('tab', name='롯데부동산 사옥').click()
                    self.edit(page, 2)
                    page.locator('[name=title]').fill('다른 매물에 적은 이름')
                    expect(page.locator('[name=title]')).to_have_value('다른 매물에 적은 이름')
                    expect(self.pictures(page)).to_have_count(1)
