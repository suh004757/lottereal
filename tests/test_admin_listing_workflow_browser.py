"""Exercise the real dashboard with a synthetic backend and blocked external traffic."""
from pathlib import Path
from urllib.parse import urlsplit
import os
import struct
import unittest

from tests.test_admin_listing_paste_browser import BASE, PUBLIC

try:
    from playwright.sync_api import expect, sync_playwright  # type: ignore[reportMissingImports]
except ImportError:
    expect = sync_playwright = None


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class ListingWorkflowBrowserTests(unittest.TestCase):
    def test_workflow_at_both_widths(self):
        assert sync_playwright is not None
        with sync_playwright() as runtime:
            executable = os.environ.get('LOTTEREAL_E2E_CHROME')
            if not Path(executable or runtime.chromium.executable_path).is_file():
                self.skipTest('Chromium is required')
            with runtime.chromium.launch(executable_path=executable, args=['--no-sandbox']) as browser:
                for width in (390, 1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as context:
                        self.exercise(context)

    def exercise(self, context):
        assert expect is not None
        def serve(route):
            url = route.request.url
            path = urlsplit(url).path
            if not url.startswith(f'{BASE}/'):
                return route.abort()
            if path == '/js/services/authService.js':
                return route.fulfill(content_type='text/javascript',body="export * from '../config/supabaseConfig.js';")
            if path == '/js/config/supabaseConfig.js':
                return route.fulfill(path=Path(__file__).with_name('listing_dashboard_fixture.mjs'),content_type='text/javascript')
            asset = PUBLIC / path.lstrip('/')
            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                return route.fulfill(path=asset,content_type={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css'}.get(asset.suffix))
            return route.abort()
        context.route('**/*',serve)
        context.add_init_script("""globalThis.sharedListingFixture = {publications:[],rows:[{
          id:'00000000-0000-4000-8000-000000000009',title:'예시 사옥',address:'서울 송파구 삼전동 1',property_type:'매매',price:50000,
          deposit:null,monthly_rent:null,currency:'KRW',images:[],closed_at:null,admin_deleted_at:null,
          created_at:'2026-01-01T00:00:00Z',last_verified_at:new Date().toISOString()}]}""")
        page = context.new_page()
        page.set_default_timeout(6000)
        page.on('dialog',lambda dialog: dialog.accept())
        errors = []
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(f'{BASE}/admin/dashboard.html#properties')
        page.keyboard.press('Escape')
        expect(page.locator('[data-listing-tabs]')).not_to_be_empty()
        page.locator('[data-listing-tabs]').get_by_role('tab',name='롯데부동산 사옥').click()
        note_link = page.get_by_role('button',name='메모 남기기',exact=True)
        note_link.click()
        notes = page.get_by_role('dialog',name='우리끼리 메모')
        expect(notes.get_by_text('아직 메모가 없습니다.')).to_be_visible()
        draft = notes.get_by_role('textbox',name='새 메모')
        save_note = notes.get_by_role('button',name='메모 저장')
        note_status = notes.get_by_role('status')
        draft.fill('다음 주에 방문 일정을 확인합니다.')
        page.evaluate('listingFixture.notes.failWrite = true')
        save_note.click()
        expect(note_status).to_contain_text('쓴 글은 그대로')
        expect(draft).to_have_value('다음 주에 방문 일정을 확인합니다.')
        page.evaluate('Object.assign(listingFixture.notes,{failWrite:false,failRead:true,delay:700,attempts:0})')
        save_note.click()
        expect(note_status).to_have_text('메모를 저장하는 중입니다.')
        save_note.evaluate("b => b.form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))")
        expect(note_status).to_contain_text('메모를 저장했습니다. 목록을 불러오지 못했습니다.')
        expect(draft).to_have_value('')
        self.assertEqual(page.evaluate('listingFixture.notes.attempts'),1)
        page.evaluate('listingFixture.notes.failRead = false')
        notes.get_by_role('button',name='닫기').click()
        note_link.click()
        expect(notes.get_by_text('다음 주에 방문 일정을 확인합니다.',exact=True)).to_be_visible()
        notes.get_by_role('button',name='닫기').click()
        page.locator('.shared-admin-nav__add').click()
        editor = page.locator('#unifiedListingEditor')
        form = editor.locator('form')
        field = lambda name: form.locator(f'[name="{name}"]')
        step = lambda name: form.get_by_role('button',name=name,exact=True).click()
        step('5. 확인')
        expect(form.get_by_role('button',name='잠실살이에 올리기',exact=True)).to_be_visible()
        missing = form.locator('[data-missing-fields] button')
        expect(missing.filter(has_text='주소')).to_have_count(1)
        expect(missing.filter(has_text='비어 있는 칸')).to_have_count(0)
        step('1. 시작')
        step('글 없이 직접 적기')
        field('address').fill('서울 송파구 삼전동 1')
        step('3. 가격')
        form.get_by_role('radio',name='매매',exact=True).check()
        form.get_by_role('button',name='+1억',exact=True).first.click()
        form.get_by_role('button',name='+1천만',exact=True).first.click()
        expect(field('price')).to_have_value('11000')
        field('price').fill('50000')
        # The name is written from the address and the kind of deal, so nobody has to type it.
        self.assertIn('매매',field('title').input_value())
        # A long step left halfway down must not hide the first field of the next one.
        step('5. 확인')
        scroller = form.locator('.admin-listing-scroll')
        scroller.evaluate('node => { node.scrollTop = 400; }')
        step('4. 사진')
        self.assertEqual(scroller.evaluate('node => node.scrollTop'),0)
        # Phone photos over 5MB are reduced and kept; unreadable files are named, not left pending.
        width, height = 1600, 1200
        large = (b'BM' + struct.pack('<IHHI',54 + width * height * 3,0,0,54)
                 + struct.pack('<IiiHHIIiiII',40,width,height,1,24,0,0,0,0,0,0) + bytes(width * height * 3))
        self.assertGreater(len(large),5 * 1024 * 1024)
        photos = form.locator('#propertyImages')
        photos.set_input_files([{'name':'large.bmp','mimeType':'image/bmp','buffer':large},
                                {'name':'broken.jpg','mimeType':'image/jpeg','buffer':b'not an image'}])
        expect(form.locator('#imagePreview img')).to_have_count(1)
        expect(editor.locator('#propertyFormMessage')).to_contain_text('넣지 못한 사진이 있습니다: broken.jpg')
        expect(form.locator('[data-listing-image-picker]')).to_be_enabled()
        editor.get_by_role('button',name='목록으로',exact=True).click()
        page.locator('.shared-admin-nav__add').click()
        step('이어서 쓰기')
        expect(field('price')).to_have_value('50000')
        editor.get_by_role('button',name='목록으로',exact=True).click()
        # A main-site building keeps its place and can still change its price from the card.
        page.locator('[data-listing-tabs]').get_by_role('tab',name='롯데부동산 사옥').click()
        card = page.locator('[data-admin-listings] li').first
        more = card.get_by_text('더보기',exact=True)
        more.focus()
        page.keyboard.press('Enter')
        expect(card.get_by_role('button',name='입주 일정',exact=True)).to_be_visible()
        page.keyboard.press('Escape')
        expect(more).to_be_focused()
        expect(card.get_by_role('button',name='입주 일정',exact=True)).to_be_hidden()
        card.get_by_text('더보기',exact=True).click(); card.get_by_role('button',name='가격 바꾸기').click()
        dialog = page.get_by_role('dialog',name='가격 바꾸기')
        dialog.locator('input').fill('50500')
        dialog.get_by_role('button',name='가격 저장').click()
        expect(page.locator('[data-listing-list-status]')).to_have_text('가격을 바꿨습니다.')
        page.evaluate('globalThis.failListingUpdate = true')
        card.get_by_text('더보기',exact=True).click(); card.get_by_role('button',name='가격 바꾸기').click()
        dialog.locator('input').fill('51000')
        dialog.get_by_role('button',name='가격 저장').click()
        expect(dialog.get_by_role('alert')).to_contain_text('가격 변경을 확인하지 못했습니다')
        dialog.get_by_role('button',name='취소').click()
        page.evaluate('globalThis.failListingUpdate = false')
        page.locator('.shared-admin-nav__add').click()
        field('pasteText').fill('엘스 전세 11억 전용 84㎡ 15층 남향 즉시입주 방 3개 욕실 2개 주차1대')
        step('읽어서 채우기')
        expect(form.locator('[data-paste-summary]')).to_be_visible()
        field('address').fill('서울 송파구 잠실동 1, 101동')
        field('total_floors').fill('30')
        field('approved_on').fill('2008-01-01')
        form.get_by_role('radio',name='세대당').check()
        step('3. 가격')
        form.get_by_role('radio',name='관리비 없음').check()
        step('5. 확인')
        visit = form.locator('[data-confirmation-visit]')
        expect(visit).to_be_hidden()
        form.get_by_role('radio',name='집주인 본인').check()
        expect(visit).to_be_visible()
        expect(visit.get_by_role('radio',name='가 봤어요',exact=True)).to_be_enabled()
        form.get_by_role('radio',name='지금 사는 세입자').check()
        expect(visit).to_be_hidden()
        expect(field('confirmation_visited').first).to_be_disabled()
        field('tenant_method').select_option('assignment')
        form.get_by_role('radio',name='전화',exact=True).check()
        form.get_by_role('radio',name='적은 가격 그대로 광고').check()
        expect(field('office_verified')).not_to_be_checked()
        field('office_verified').check()
        step('잠실살이에 올리기')
        expect(missing.filter(has_text='집주인 동의')).to_have_count(1)
        self.assertEqual(page.evaluate('listingFixture.publications.length'),0)
        field('landlord_consent').check()
        step('잠실살이에 올리기')
        expect(editor.get_by_text('잠실살이에 올렸습니다.')).to_be_visible()
        publication = page.evaluate('listingFixture.publications.at(-1)')
        self.assertEqual(publication['tier'],'tenant_listed')
        self.assertEqual(publication['legal_display']['deposit'],110000)
        self.assertNotIn('visited_on',publication['verification_evidence'])
        editor.locator('#propertyFormMessage').get_by_role('button',name='목록으로').click()
        jamsil = page.locator('[data-admin-listings] > li').filter(has_text='잠실살이에 공개 중')
        jamsil.get_by_text('더보기',exact=True).click(); jamsil.get_by_role('button',name='가격 바꾸기').click()
        expect(field('price')).to_be_focused()
        expect(dialog).to_have_count(0)
        expect(field('price')).to_have_value('110000')
        price_readout = form.locator('[data-money-readout="price"]')
        expect(price_readout).to_have_text('현재 가격: 11억')
        field('price').fill('111000')
        expect(price_readout).to_contain_text('현재 가격: 11억, 바꿀 가격:')
        expect(field('price')).to_have_value('111000')
        self.assertEqual(len(page.evaluate('listingFixture.publications')),1)
        step('5. 확인')
        expect(field('office_verified')).not_to_be_checked()
        expect(field('landlord_consent')).not_to_be_checked()
        field('office_verified').check()
        field('landlord_consent').check()
        step('수정한 내용 저장')
        expect(editor.get_by_text('수정한 내용을 저장했습니다.')).to_be_visible()
        self.assertEqual(page.evaluate('listingFixture.publications.at(-1).legal_display.deposit'),111000)
        editor.locator('#propertyFormMessage').get_by_role('button',name='목록으로').click()
        page.evaluate("""() => listingFixture.publications.push({
            ...listingFixture.publications.at(-1),tier:'ad_unconfirmed',intake_channel:'직방',
            verified_at:new Date(Date.now()+1000).toISOString(),verification_evidence:{requested_on:'2026-12-17'}
        })""")
        jamsil.locator('[data-edit]').click()
        step('5. 확인')
        form.get_by_text('과거 확인 기록',exact=True).click()
        history = form.locator('[data-publication-history] li')
        self.assertTrue(history.first.inner_text().startswith('중개사 재확인 필요 · 올린 날 '))
        expect(history.first).to_contain_text('· 직방 · 의뢰일 2026-12-17')
        expect(history.nth(1)).to_contain_text('· 임차인 의뢰')
        editor.get_by_role('button',name='목록으로',exact=True).click()
        page.evaluate("location.hash = 'pf-requests'")
        page.locator('#pf-requests-section tbody').get_by_role('button',name='잠실동').click()
        page.get_by_role('button',name='매물로 만들기').click()
        expect(field('title')).to_have_value('잠실동 전세')
        step('3. 가격')
        expect(field('price')).to_have_value('100000')
        self.assertEqual(errors,[])
