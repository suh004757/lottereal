"""Visitor navigation with synthetic inventory; no requests are submitted."""
import json
import unittest
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from tests import test_form_input_browser as fixture


@unittest.skipUnless(fixture.sync_playwright and Path(fixture.CHROME).is_file(), 'Chromium required')
class VisitorFlowBrowserTest(unittest.TestCase):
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
