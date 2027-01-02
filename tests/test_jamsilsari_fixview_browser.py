"""First-viewport measurements using the real pages and an isolated, fictional inventory."""
from datetime import datetime, timedelta, timezone
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import unittest
from urllib.parse import parse_qs, urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

ORIGIN = 'http://127.0.0.1'
ROOT = ORIGIN + '/jamsilsari/'
IDS = [f'00000000-0000-4000-8000-{i:012d}' for i in range(1, 4)]
OFFICE = '00000000-0000-4000-8000-000000000010'


@unittest.skipUnless(CHROME and sync_playwright, 'Playwright and Chromium required')
class FixviewBrowserTest(unittest.TestCase):
    def setUp(self):
        runtime = sync_playwright().start()
        self.addCleanup(runtime.stop)
        self.browser = runtime.chromium.launch(executable_path=CHROME)
        self.writes = []
        self.assets = {}
        if revision := os.getenv('FIXVIEW_BASE_REV'):
            for name in ('accountPage.mjs', 'browsePage.mjs', 'detailTools.mjs', 'memberPublicPage.mjs', 'platformListings.mjs'):
                self.baseline(revision, 'jamsilsari/js/' + name)
            self.baseline(revision, 'jamsilsari/platform.css')
        stamp = datetime.now(timezone.utc).isoformat()
        self.rows = [dict(id=id, title=f'가상 빌라 월세 {i + 1}', address='삼전동 9999-100',
                          price=20, deposit=1000, monthly_rent=20, property_type='월세',
                          created_at=stamp, images=['/img/bg-img/slide1.jpg?photo=' + str(j) for j in range(2 - i)])
                     for i, id in enumerate(IDS)]
        display = dict(location=self.rows[0]['address'], use='다세대주택', area=41.25, floor=3, total_floors=6,
                       move_in='즉시', rooms=2, baths=1, approved_on='2015-03-10', parking=0, parking_basis='세대당',
                       fee=5, fee_basis='정액 관리비', direction='남향', direction_basis='거실', deposit=1000, rent=20)
        advertised = (datetime.now(timezone.utc) - timedelta(days=40)).isoformat()  # old enough for the recheck label
        self.verifications = [dict(listing_id=id, tier='ad_unconfirmed', publication_stage='ad_unconfirmed',
                                   verified_at=advertised, transaction_type='월세', legal_display=display) for id in IDS]

    def baseline(self, revision, path):
        self.assets['/' + path] = subprocess.check_output(['git', 'show', f'{revision}:public/{path}'], cwd=PUBLIC.parent)

    def page(self, width, height):
        context = self.browser.new_context(viewport={'width': width, 'height': height}, has_touch=width < 704)
        self.addCleanup(context.close)
        context.route('**/*', self.serve)
        page = context.new_page()
        page.set_default_timeout(5000)
        return page

    def serve(self, route):
        request = route.request
        url = urlsplit(request.url)
        cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
        if request.method == 'OPTIONS':
            return route.fulfill(status=204, headers=cors)
        if url.path.startswith('/rest/v1/'):
            table = url.path.rsplit('/', 1)[-1]
            if table in ('member_confirm_listing', 'member_close_listing'):
                self.writes.append((table, request.post_data_json))
                return route.fulfill(json=True, headers=cors)
            data = {'property_listings': self.rows, 'pf_public_listing_verifications_h1': self.verifications,
                    'pf_visit_enabled': True,
                    'member_list_my_listings': [dict(id=IDS[0], office_id=OFFICE, status='active', title='가상 사무소 매물')],
                    'member_my_office_context': dict(office_id=OFFICE, role='대표')}.get(table, [])
            if isinstance(data, list):
                for key in ('id', 'listing_id'):
                    query = parse_qs(url.query).get(key, [''])[0]
                    if query.startswith('eq.'):
                        data = [r for r in data if r.get(key) == query[3:]]
                    if query.startswith('gt.'):
                        data = [r for r in data if r.get(key, '') > query[3:]]
                if 'vnd.pgrst.object' in request.headers.get('accept', ''):
                    data = data[0] if data else None
            return route.fulfill(json=data, headers=cors)
        if request.method != 'GET' or not request.url.startswith(ORIGIN + '/'):
            return route.abort()
        if url.path == '/capture-font.otf' and (font := os.getenv('FIXVIEW_KOREAN_FONT')):
            return route.fulfill(path=font, content_type='font/otf')
        asset = (PUBLIC / url.path.lstrip('/')).resolve()
        if not asset.is_file() or not asset.is_relative_to(PUBLIC):
            return route.fulfill(status=404)
        kind = 'text/javascript' if asset.suffix in ('.js', '.mjs') else mimetypes.guess_type(asset)[0]
        if url.path in self.assets:
            return route.fulfill(body=self.assets[url.path], content_type=kind)
        return route.fulfill(path=asset, content_type='text/html; charset=utf-8' if kind == 'text/html' else kind)

    def capture(self, page, kind, width):
        if output := os.getenv('FIXVIEW_CAPTURE_DIR'):
            folder = Path(output)
            folder.mkdir(parents=True, exist_ok=True)
            phase = os.getenv('FIXVIEW_CAPTURE_PHASE', 'after')
            page.screenshot(path=folder / f'{phase}-{kind}-{width}.png', animations='disabled')

    def use_capture_font(self, page):
        if os.getenv('FIXVIEW_KOREAN_FONT'):
            page.evaluate('''async () => {
                for (const family of ['Hahmlet', 'IBM Plex Sans KR']) {
                    document.fonts.add(await new FontFace(family, 'url(/capture-font.otf)').load());
                }
                document.querySelector('.lr-analytics-notice').style.fontFamily = 'IBM Plex Sans KR';
            }''')

    def test_first_viewports(self):
        from playwright.sync_api import expect
        for width, height in ((360, 740), (390, 844), (1280, 900)):
            with self.subTest(width=width):
                page = self.page(width, height)
                page.goto(ROOT + 'listing.html?id=' + IDS[0])
                image = page.locator('.photo-open img')
                expect(image).to_be_visible()
                page.wait_for_function('document.querySelector(".photo-open img").naturalWidth > 0')
                expect(page.locator('[data-analytics-notice]')).to_be_visible()
                expect(page.get_by_role('link', name='이 집 보고 싶어요')).to_be_visible()
                self.use_capture_font(page)
                self.capture(page, 'listing', width)
                photo = image.bounding_box()
                price = page.locator('.detail-top .price').bounding_box()
                notice = page.locator('[data-analytics-notice]').bounding_box()
                if not self.assets:
                    self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
                    if width < 704:
                        self.assertLess(photo['y'] + photo['height'], price['y'])
                        self.assertLess(price['y'] + price['height'], notice['y'])
                        expect(page.locator('.detail-top .stamp')).to_be_hidden()
                        expect(page.get_by_text('중개사 재확인 필요', exact=True)).to_be_visible()
                    else:
                        self.assertLess(price['y'], photo['y'])
                        expect(page.locator('.detail-top .stamp')).to_be_visible()
                page.goto(ROOT + 'index.html')
                card = page.locator('#results .card').first
                expect(card).to_be_visible()
                if not self.assets:
                    self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
                    note = page.locator('.ad-unconfirmed-note')
                    self.assertEqual(note.bounding_box()['y'] > card.bounding_box()['y'], width < 704)
                self.use_capture_font(page)
                self.capture(page, 'home', width)
                print(f'{width}x{height}: photo={photo["y"]:.1f}, photo_end={photo["y"] + photo["height"]:.1f}, '
                      f'price={price["y"]:.1f}, price_end={price["y"] + price["height"]:.1f}, '
                      f'notice={notice["y"]:.1f}, home_card={card.bounding_box()["y"]:.1f}', flush=True)

    def test_public_reading_and_tap_sizes(self):
        from playwright.sync_api import expect
        for width in (360, 390, 1280):
            with self.subTest(width=width):
                page = self.page(width, 900)
                page.goto(ROOT + 'guide.html')
                login = page.get_by_role('link', name='로그인', exact=True).first
                box = login.bounding_box()
                self.assertGreaterEqual(round(min(box['width'], box['height']), 2), 44)
                for link in page.locator('.how-jump a').all():
                    self.assertGreaterEqual(link.evaluate('el => parseFloat(getComputedStyle(el).fontSize)'), 15)
                page.goto(ROOT + 'listing.html?id=' + IDS[0])
                note = page.locator('.detail .stamp-note, #detail .stamp-note').first
                expect(note).to_be_visible()
                self.assertGreaterEqual(note.evaluate('el => parseFloat(getComputedStyle(el).fontSize)'), 15)
                page.goto(ROOT + 'visit.html?id=' + IDS[0])
                days = page.locator('.visit-chips input[name=days] + span')
                expect(days.first).to_be_visible()
                for day in days.all():
                    self.assertGreaterEqual(day.evaluate('el => parseFloat(getComputedStyle(el).fontSize)'), 15)
                    self.assertGreaterEqual(round(day.bounding_box()['height'], 2), 44)
                    self.assertGreaterEqual(day.evaluate('el => el.clientWidth'), day.evaluate('el => el.scrollWidth'))
                self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), width)

    def test_written_introduction_shows_only_when_there_is_one(self):
        self.rows[0]['intro'] = '<b>거실</b>이 따로 있어요.\n\n엘리베이터가 있어요.'
        for width, height in ((390, 844), (1280, 800)):
            page = self.page(width, height)
            page.goto(f'{ORIGIN}/jamsilsari/listing.html?id={IDS[0]}')
            intro = page.locator('.listing-intro')
            intro.wait_for()
            self.assertEqual(intro.locator('p').text_content(), self.rows[0]['intro'])
            self.assertLess(intro.bounding_box()['y'], page.locator('.legal-info').first.bounding_box()['y'])
            self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)
            self.capture(page, 'intro', width)
            page.goto(f'{ORIGIN}/jamsilsari/listing.html?id={IDS[1]}')
            page.locator('.legal-info').first.wait_for()
            self.assertEqual(page.locator('.listing-intro').count(), 0)

    def test_gallery_keyboard_touch_and_partial_cost_to_comparison(self):
        from playwright.sync_api import expect
        page = self.page(390, 844)
        page.goto(ROOT + 'listing.html?id=' + IDS[0])
        photo = page.locator('.photo-open')
        count = page.locator('.gallery-count-compact')
        expect(count).to_have_text('1/2')
        quick = page.locator('.detail-quick')
        back, share, favorite = (quick.locator(s) for s in ('.back', '.share-control > button', '.fav'))
        previous = page.get_by_role('button', name='이전 사진')
        following = page.get_by_role('button', name='다음 사진')
        for control in (back, share, favorite, previous, following):
            box = control.bounding_box()
            self.assertGreaterEqual(round(min(box['width'], box['height']), 2), 44)
        self.assertEqual(len({round(control.bounding_box()['y'] + control.bounding_box()['height']/2) for control in (back, share, favorite)}), 1)
        back.focus()
        for control in (share, favorite, photo, previous, following):
            page.keyboard.press('Tab')
            expect(control).to_be_focused()
        page.keyboard.press('Enter')
        expect(count).to_have_text('2/2')
        page.keyboard.press('ArrowRight')
        expect(count).to_have_text('1/2')
        photo.evaluate('''node => {
            for (const [type,x] of [['touchstart',250], ['touchend',100]]) {
                const touch = new Touch({identifier:1,target:node,clientX:x,clientY:200});
                node.dispatchEvent(new TouchEvent(type,{changedTouches:[touch]}));
            }
        }''')
        expect(count).to_have_text('2/2')
        photo.press('Enter')
        expect(page.get_by_role('dialog', name='매물 사진 크게 보기')).to_be_visible()
        page.keyboard.press('Escape')
        expect(photo).to_be_focused()
        page.locator('[data-notice-required]').click()
        expect(page.get_by_text('25만원', exact=True)).to_be_visible()
        favorite.click()
        expect(page.get_by_role('link', name='비교해 보기')).to_have_count(0)
        page.goto(ROOT + 'listing.html?id=' + IDS[1])
        expect(page.locator('.photo-open')).to_be_visible()
        expect(page.locator('.gallery-controls')).to_be_hidden()
        page.locator('.detail-quick .fav').click()
        page.get_by_role('link', name='비교해 보기').click()
        expect(page.locator('#compare')).to_be_focused()
        for button in page.locator('#favorites [data-compare]').all():
            button.click()
        row = page.get_by_role('row', name='임대 실부담 비용', exact=False)
        expect(row.get_by_text('월 확인된 금액 25만원', exact=False)).to_have_count(2)
        expect(row.get_by_text('기타 고정비는 별도로 확인해 주세요.', exact=True)).to_have_count(2)
        page.goto(ROOT + 'listing.html?id=' + IDS[2])
        expect(page.locator('.photo-missing')).to_be_visible()
        expect(page.locator('.gallery-controls')).to_have_count(0)

    def test_office_reconfirm_yes_no_and_cancel(self):
        from playwright.sync_api import expect
        page = self.page(360, 740)
        page.goto(ROOT + 'terms.html')
        user = {'id': IDS[2], 'aud': 'authenticated'}
        session = dict(access_token='a.b.c', refresh_token='r', expires_in=3600,
                       expires_at=int(datetime.now().timestamp()) + 3600, user=user)
        page.evaluate('s => localStorage.setItem("jamsilsari-member-session", s)', json.dumps(session))
        page.goto(ROOT + 'office.html')
        reconfirm = page.get_by_role('button', name='재확인', exact=True)
        question = page.get_by_role('dialog', name='이 집, 지금도 거래할 수 있나요?')
        reconfirm.click()
        expect(question.get_by_role('button', name='취소')).to_be_focused()
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
        page.keyboard.press('Escape')
        expect(reconfirm).to_be_focused()
        self.assertEqual(self.writes, [])
        reconfirm.click()
        question.get_by_role('button', name='네, 가능해요').click()
        expect(page.get_by_text('재확인했어요.')).to_be_visible()
        self.assertEqual(self.writes, [('member_confirm_listing', {'listing_id': IDS[0]})])
        reconfirm.click()
        prompts = []
        def dismiss(prompt):
            prompts.append(prompt.message)
            prompt.dismiss()
        page.once('dialog', dismiss)
        question.get_by_role('button', name='아니요, 끝났어요').click()
        self.assertIn('거래완료', prompts[0])
        self.assertEqual(len(self.writes), 1)
        reconfirm.click()
        page.once('dialog', lambda prompt: prompt.accept())
        question.get_by_role('button', name='아니요, 끝났어요').click()
        expect(page.get_by_text('거래완료 처리했어요.')).to_be_visible()
        self.assertEqual(self.writes[1:], [('member_close_listing',
                                              {'listing_id': IDS[0], 'new_status': 'completed', 'source': 'deal_completed'})])
