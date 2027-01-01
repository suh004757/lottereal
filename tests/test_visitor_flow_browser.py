"""Visitor navigation with synthetic inventory; no requests are submitted."""
import json
import unittest
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from tests import test_form_input_browser as fixture
from tests.test_listing_number_browser import AD, CLIENT, OWN


@unittest.skipUnless(fixture.sync_playwright and Path(fixture.CHROME).is_file(), 'Chromium required')
class VisitorFlowBrowserTest(unittest.TestCase):
    def test_shared_listing_and_public_exit_routes(self):
        from playwright.sync_api import expect

        client = CLIENT.replace('images:[]', "images:['/img/bg-img/slide1.jpg','/img/bg-img/slide2.jpg']")
        client = client.replace("const tables =", """
          Object.assign(rows[0],{property_type:'월세',deposit:12300,monthly_rent:20});
          Object.assign(v[0],{transaction_type:'월세',publication_stage:'ad_missing',
            legal_display:{...v[0].legal_display,rent:20,fee:5,fee_basis:'정액 관리비'}});
          const tables =""")
        with fixture.sync_playwright() as pw, pw.chromium.launch(executable_path=fixture.CHROME, args=['--no-sandbox']) as browser:
            for width in (390, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':844}, has_touch=width==390, service_workers='block') as ctx:
                    fixture.FormInputBrowserTest().fixture(ctx, client)
                    ctx.route('**/jamsilsari/', lambda route: route.fulfill(path=fixture.PUBLIC / 'jamsilsari/index.html'))
                    ctx.add_init_script('''
                      Object.defineProperty(navigator,'clipboard',{value:{writeText:async (url)=>{
                        if (!window.allowCopy) throw new Error('denied');
                        window.copiedURL = url;
                      }}});
                      Object.defineProperty(navigator,'share',{value:innerWidth===390 ? async data=>{
                        if (!window.allowShare) throw new Error('unavailable');
                        window.sharedURL = data.url;
                      } : undefined});
                    ''')
                    page = ctx.new_page()
                    page.set_default_timeout(6000)
                    self.goto(page, 'listing', id=AD)
                    expect(page.locator('.listing-number')).to_contain_text('90000001')
                    call = page.locator('.detail-actions a[href^="tel:"]')
                    expect(call).to_be_visible()
                    expect(page.locator('.listing-number')).to_be_in_viewport()
                    self.check_tap_size(call)
                    self.assertRegex(call.get_attribute('href') or '', r'^tel:[0-9]+$')
                    share = page.locator('.share-control > button')
                    dialog = page.locator('.share-dialog')
                    address = dialog.get_by_role('textbox', name='공유 링크')
                    share.click()
                    dialog.get_by_role('button', name='카카오톡으로 보내기').click()
                    expect(dialog.locator('[role=status]')).to_contain_text('열지 못')
                    expect(address).to_be_visible()
                    expect(address).to_be_focused()
                    self.assertEqual(address.evaluate('el => el.value.slice(el.selectionStart,el.selectionEnd)'), address.input_value())
                    dialog.get_by_role('button', name='링크 복사').click()
                    expect(dialog.locator('[role=status]')).to_contain_text('자동으로 복사하지 못')
                    expect(address).to_be_visible()
                    shared = address.input_value()
                    self.assertEqual(urlsplit(shared).query, 'id=' + AD)
                    expect(address).to_be_focused()
                    page.evaluate('window.allowCopy = true')
                    dialog.get_by_role('button', name='링크 복사').click()
                    expect(dialog.locator('[role=status]')).to_contain_text('복사했')
                    self.assertEqual(page.evaluate('window.copiedURL'),shared)
                    if width == 390:
                        native = dialog.get_by_role('button', name='다른 앱으로 보내기')
                        native.click()
                        expect(dialog.locator('[role=status]')).to_contain_text('열지 못')
                        expect(address).to_be_visible()
                        expect(address).to_be_focused()
                        page.evaluate('window.allowShare = true')
                        native.click()
                        expect(dialog).to_be_hidden()
                        self.assertEqual(page.evaluate('window.sharedURL'),shared)
                    else:
                        dialog.get_by_role('button', name='닫기').click()
                    share.click()
                    expect(address).to_be_hidden()
                    expect(dialog.locator('[role=status]')).to_be_empty()
                    dialog.get_by_role('button', name='닫기').click()
                    page.goto(shared)
                    expect(page.locator('.listing-number')).to_contain_text('90000001')
                    page.get_by_role('button', name='다음 사진').click()
                    page.get_by_role('button', name='매물 사진 2 크게 보기').click()
                    lightbox = page.get_by_role('dialog', name='매물 사진 크게 보기')
                    expect(lightbox.get_by_role('img',name='매물 사진 2')).to_be_visible()
                    lightbox.get_by_role('button',name='닫기').click()
                    expect(page.locator('.detail-top .price')).to_contain_text('20만원')
                    expect(page.locator('.detail-top')).to_contain_text('올린 날')
                    expect(page.get_by_text('중개사 재확인 필요',exact=True).first).to_be_visible()
                    expect(page.get_by_text('삼전동 9999-1',exact=True).first).to_be_visible()
                    costs = page.locator('section.panel').filter(has=page.get_by_role('heading',name='매달 내는 돈'))
                    expect(costs.get_by_text('확인된 금액',exact=True)).to_be_visible()
                    expect(costs.get_by_text('25만원',exact=True)).to_be_visible()
                    expect(costs.get_by_text('기타 고정비는 별도로 확인해 주세요.',exact=True)).to_be_visible()
                    others = page.get_by_role('navigation',name='다른 매물')
                    expect(others.get_by_role('link',name='다른 월세 보기')).to_have_attribute('href','index.html?type=%EC%9B%94%EC%84%B8#listings')
                    expect(others.get_by_role('link',name='삼전동 매물 보기')).to_have_attribute('href','index.html?district=%EC%82%BC%EC%A0%84%EB%8F%99#listings')
                    page.locator('.page-intro .back').click()
                    page.locator(f'#results a[href="listing.html?id={OWN}"]').first.click()
                    expect(page.locator('.listing-number')).to_contain_text('삼전 3번')

                    self.goto(page, 'listing', id=AD)
                    page.get_by_role('link', name='이 집 보고 싶어요').click()
                    page.locator('.visit-chips input[name=days] + span').first.click()
                    page.locator('#visit-form summary').click()
                    self.check_layout(page, width)

                    self.goto(page, 'guide')
                    page.locator('.how-jump a[href="#faq"]').click()
                    page.get_by_text('꼭 가입해야 하나요?', exact=True).click()
                    self.check_layout(page, width)
                    page.locator('a[href="building.html"]').first.click()
                    expect(page.locator('#building-login a')).to_be_visible()
                    self.check_layout(page, width)
                    page.locator('#building-login a').click()
                    page.wait_for_url('**/login.html?**')

                    self.goto(page, 'complex', id='park-rio')
                    self.check_layout(page, width)
                    page.get_by_role('link', name='나오면 연락 받기').click()
                    expect(page.locator('#seek-form')).to_be_visible()
                    self.check_layout(page, width)
                    page.locator('a[href="guide.html#seek"]').click()
                    page.locator('#request a[href="request.html"]').click()
                    page.locator('.request-extras > summary').click()
                    self.check_layout(page, width)
                    page.locator('.request-lookup').click()
                    expect(page.locator('#building-login a')).to_be_visible()

                    self.goto(page, 'status')
                    expect(page.locator('#status-unavailable')).to_be_visible()
                    self.check_layout(page, width)
                    self.goto(page, 'inquiry')
                    expect(page.locator('#talk-start')).to_be_visible()
                    head = page.get_by_role('link', name='매물 보기', exact=True).first
                    self.check_tap_size(head)
                    self.check_layout(page, width)
                    head.click()
                    expect(page.locator('#results .card').first).to_be_visible()
                    self.check_layout(page, width)
                    if width == 390:
                        page.locator('#open-conditions').click()
                        self.check_layout(page, width)
                        page.locator('#close-conditions').click()
                    self.assertIsNone(page.evaluate('window.writes'))

    def check_tap_size(self, target):
        box = target.bounding_box()
        assert box is not None
        self.assertGreaterEqual(min(box['width'], box['height']), 44)

    def check_layout(self, page, width):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'), width)
        small = page.evaluate('''() => [...document.querySelectorAll('main button, main summary, main textarea, main select, main input:not([type=radio],[type=checkbox])')]
          .filter(el => el.getClientRects().length)
          .filter(el => el.getBoundingClientRect().height < 44 || (el.matches('input,textarea,select') && parseFloat(getComputedStyle(el).fontSize) < 16))
          .map(el => [el.textContent.trim().slice(0,30) || el.name || el.id, Math.round(el.getBoundingClientRect().height),getComputedStyle(el).fontSize])''')
        self.assertEqual(small, [], page.url)

    def test_search_handoff_and_complex_conditions(self):
        from playwright.sync_api import expect

        with fixture.sync_playwright() as pw, pw.chromium.launch(executable_path=fixture.CHROME, args=['--no-sandbox']) as browser:
            for width in (390, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block') as ctx:
                    fixture.FormInputBrowserTest().fixture(ctx)
                    page = ctx.new_page()
                    page.set_default_timeout(8000)
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    self.search(page, width, expect)
                    self.complex(page, expect)
                    self.assertEqual(errors, [])

    def goto(self, page, name, **params):
        page.goto(f'{fixture.ORIGIN}/jamsilsari/{name}.html?{urlencode(params)}', wait_until='domcontentloaded')

    def search(self, page, width, expect):
        # A 동 chosen by the address must survive the next filter change.
        self.goto(page, 'index', type='전세', district='삼전동')
        expect(page.locator('[name=district]')).to_have_value('삼전동')
        if width == 1280:
            page.locator('#filters [name=rooms]').select_option('2')
            page.wait_for_url('**rooms=2**')
            expect(page.locator('#applied-filters')).to_contain_text('삼전동')
        self.goto(page, 'index', type='전세')
        mobile = width == 390
        if mobile:
            page.locator('#open-conditions').click()
        district = page.locator('[name=district]')
        rooms = page.locator('#filters [name=rooms]')
        expect(district.locator('option[value=잠실동]')).to_be_attached()
        before_rooms = district if mobile else page.locator('[name=area]')
        before_rooms.focus()
        page.keyboard.press('Tab')
        expect(rooms).to_be_focused()
        first, second = before_rooms.bounding_box(), rooms.bounding_box()
        self.assertLess((round(first['y']), first['x']), (round(second['y']), second['x']))
        district.select_option('잠실동')
        rooms.select_option('4+')
        if mobile:
            page.get_by_role('button', name='조건 적용').click()
        expect(page.locator('#count')).to_have_text('0건')
        page.locator('#results').get_by_role('link', name='원하는 조건 남기기').click()
        seek = page.locator('#seek-form')
        place = seek.locator('#seek-places [value=잠실동]')
        expect(place).to_be_checked()
        expect(seek.locator('[name=rooms]:checked')).to_have_value('4개 이상')
        place.uncheck()
        seek.locator('#seek-places [value=삼전동]').check()
        seek.locator('[name=rooms][value="1개"]').check()
        expect(seek.locator('#seek-places [value=삼전동]')).to_be_checked()
        expect(seek.locator('[name=rooms]:checked')).to_have_value('1개')

        for value, label in (('2', '2개'), ('3', '3개'), ('0', '상관없어요'), ('__proto__', '상관없어요')):
            self.goto(page, 'seek', rooms=value, place='없는동')
            expect(seek).to_be_visible()
            expect(seek.locator('#seek-places input:checked')).to_have_count(0)
            expect(seek.locator('[name=rooms]:checked')).to_have_value(label)

        self.goto(page, 'seek', complex='ricenz', place='잠실동', rooms='1')
        expect(seek.locator('#seek-places [value=리센츠]')).to_be_checked()
        expect(seek.locator('#seek-places input:checked')).to_have_count(2)

    def complex(self, page, expect):
        catalog = json.loads((fixture.PUBLIC / 'jamsilsari/data/complexes.json').read_text())
        complex_data = next(c for c in catalog['complexes'] if c['slug'] == 'park-rio')
        self.goto(page, 'complex', id='park-rio')
        detail = page.locator('#complex-detail')
        prices = detail.locator('#area-prices')
        expect(prices).to_contain_text(f'{catalog["asOf"]} 기준')
        expect(prices).to_contain_text('3건 미만이면 최근 거래만 표시합니다.')
        expect(prices.get_by_role('row', name=f'{complex_data["areas"][0]["area"]}㎡', exact=False).first).to_contain_text(f'{complex_data["areas"][0]["sale"]["count"]}건')
        action = detail.get_by_role('link', name='나오면 연락 받기')
        expect(detail.locator('a[href*="seek.html?"]')).to_have_count(1)
        action.click()
        expect(page.locator('#budget')).to_have_value('')

        self.goto(page, 'complex', id='park-rio', type='월세')
        expect(action).to_be_visible()
        detail.get_by_label('보증금 상한 (만원)').fill('3억 5천만원')
        detail.get_by_label('월세 상한 (만원)').fill('120')
        self.assertEqual(urlsplit(action.get_attribute('href')).path.split('/')[-1], 'seek.html')
        action.click()
        expect(page.locator('#budget')).to_have_value('35000')
        expect(page.locator('#monthly')).to_have_value('120')
        expect(page.locator('#seek-places [value=파크리오]')).to_be_checked()
