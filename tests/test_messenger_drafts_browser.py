"""A listing sent to the bot is opened, checked and posted in the real admin screen. Invented data; no network."""
import os
import tempfile
import unittest

from tests import test_admin_imported_listings_browser as imported
from tests.test_international_browser_e2e import CHROME, sync_playwright

DRAFTS = '''
const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII='),c => c.charCodeAt(0));
globalThis.draftFixture = {done:[],rows:[
  {id:'00000000-0000-4000-8000-0000000000d2',number:12,at:'2027-01-01T05:00:00Z',mine:false,by:'예시 직원',photos:3,missed:1,texts:1,
   texts_list:['잠실동 빌라 전세 1억 9천, 전용 41.25㎡, 3층 총 6층, 방 2개, 욕실 1개, 남향, 주차 1대, 즉시 입주 010-0000-0000'],paths:['telegram/a/1.jpg','telegram/a/2.jpg','telegram/a/broken.jpg']},
  {id:'00000000-0000-4000-8000-0000000000d1',number:11,at:'2027-01-01T04:00:00Z',mine:true,by:null,photos:0,missed:0,texts:0,texts_list:[],paths:[]}]};
const publicStorage = client.storage.from();
client.storage = {from:() => ({...publicStorage,download:async path => path.includes('broken') ? {data:null,error:{message:'gone'}} : {data:new Blob([pixel],{type:'image/png'}),error:null}})};
const beforeDrafts = client.rpc;
client.rpc = (name,args) => {
  if (name === 'pf_admin_messenger_drafts') return {data:structuredClone(draftFixture.rows)};
  if (name === 'pf_admin_messenger_draft_done') {
    draftFixture.done.push([args.p_draft,args.p_listing]);
    draftFixture.rows = draftFixture.rows.filter(row => row.id !== args.p_draft);
    return {data:true};
  }
  return beforeDrafts(name,args);
};
'''


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium are required')
class MessengerDraftsBrowserTests(unittest.TestCase):
    bind_fixture = imported.ImportedListingsBrowserTests.bind_fixture
    fill_post_form = imported.ImportedListingsBrowserTests.fill_post_form

    def setUp(self):
        original = imported.RPC_FIXTURE
        imported.RPC_FIXTURE = original + DRAFTS
        self.addCleanup(setattr, imported, 'RPC_FIXTURE', original)

    def test_open_post_and_drop(self):
        with tempfile.TemporaryDirectory(prefix='admin-drafts-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-crash-reporter'],
                    env={'HOME': home, 'XDG_CONFIG_HOME': home, 'XDG_CACHE_HOME': home}) as browser:
                for width in (390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                        self.exercise(context, width)

    def test_one_job_without_the_admin_menus(self):
        from playwright.sync_api import expect
        with tempfile.TemporaryDirectory(prefix='admin-simple-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                    args=['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-crash-reporter'],
                    env={'HOME': home, 'XDG_CONFIG_HOME': home, 'XDG_CACHE_HOME': home}) as browser:
                for width in (360, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as context:
                        self.bind_fixture(context)
                        page = context.new_page()
                        errors = []
                        page.on('pageerror', lambda error: errors.append(str(error)))
                        page.goto(imported.BASE + '/admin/dashboard.html?simple=1#new-listing')
                        expect(page.locator('#unifiedListingEditor')).to_be_visible()
                        bar = page.get_by_role('navigation', name='화면 바꾸기')
                        expect(bar.get_by_role('link')).to_have_text(['손님 화면', '사무소 화면', '관리자 화면'])
                        expect(page.locator('.admin-sidebar')).to_be_hidden()
                        self.assertTrue(page.url.endswith('?simple=1#properties'))
                        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
                        if out := os.environ.get('OFFICE_CAPTURES'):
                            page.screenshot(path=f'{out}/simple-{width}.png')
                        self.assertGreater(page.locator('#unifiedListingEditor').bounding_box()['width'], min(width, 1120) * .85)
                        page.locator('#closeModal').click()
                        page.wait_for_url('**/jamsilsari/office.html')
                        page.goto(imported.BASE + '/admin/dashboard.html?simple=1#listings')
                        bar.get_by_role('link', name='관리자 화면').wait_for()
                        if out := os.environ.get('OFFICE_CAPTURES'):
                            page.screenshot(path=f'{out}/simple-list-{width}.png')
                        bar.get_by_role('link', name='관리자 화면').click()
                        expect(page.locator('.admin-sidebar')).to_be_visible()
                        expect(bar).to_have_count(0)
                        self.assertEqual(errors, [])

    def exercise(self, context, width):
        from playwright.sync_api import expect
        self.bind_fixture(context)
        page = context.new_page()
        page.set_default_timeout(12000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda dialog: dialog.accept())
        page.goto(imported.BASE + '/admin/dashboard.html#imported-listings')
        root = page.locator('#properties-section')
        drafts = root.locator('[data-messenger-drafts]')
        expect(drafts.get_by_role('listitem')).to_have_count(2)
        expect(root.get_by_role('tab', name='올리기 전 2')).to_be_visible()
        first = drafts.get_by_role('listitem').first
        expect(first).to_contain_text('12번, 예시 직원 님이 보냄')
        expect(first.locator('img')).to_have_count(2)
        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
        if out := os.environ.get('OFFICE_CAPTURES'):
            page.screenshot(path=f'{out}/drafts-{width}.png')
        first.get_by_role('button', name='이 내용으로 매물 쓰기').click()
        editor = root.locator('#unifiedListingEditor')
        expect(editor.locator('[name=price]')).to_have_value('19000')
        expect(editor.locator('[name=area]')).to_have_value('41.25')
        expect(editor.locator('#imagePreview img')).to_have_count(2)
        expect(editor.locator('#propertyFormMessage')).to_contain_text('사진 2장은 옮기지 못했습니다')
        self.assertNotIn('010', editor.locator('[name=description]').input_value())
        self.assertEqual(page.evaluate('draftFixture.done'), [])
        for name, value in (('address', '가상예시동 98765-1'), ('floor', '3'), ('total_floors', '6')):
            editor.locator(f'[name={name}]').fill(value)
        self.fill_post_form(editor)
        editor.get_by_role('button', name='잠실살이에 올리기', exact=True).click()
        expect(editor.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
        listing = page.evaluate('listingFixture.publications[0].listing_id')
        self.assertEqual(page.evaluate('draftFixture.done'), [['00000000-0000-4000-8000-0000000000d2', listing]])
        editor.locator('#propertyFormMessage').get_by_role('button', name='목록으로').click()
        expect(drafts.get_by_role('listitem')).to_have_count(1)
        drafts.get_by_role('button', name='목록에서 빼기').click()
        expect(drafts).to_be_hidden()
        self.assertEqual(page.evaluate('draftFixture.done[1]'), ['00000000-0000-4000-8000-0000000000d1', None])
        self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
