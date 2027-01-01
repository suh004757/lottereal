"""Standalone register journey; every non-fixture request is blocked."""
import os
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC
from tests.test_international_browser_e2e import CHROME, sync_playwright


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class BuildingPageBrowserTest(unittest.TestCase):
    def test_lookup_and_download(self):
        browser_args = ['--no-sandbox', '--disable-dev-shm-usage']
        buildings = [{'name': '시험 건물', 'dong': 'A동', 'approvalDate': '2020-01-20',
                      'mainUse': '공동주택', 'otherUse': '다세대주택', 'parking': 7,
                      'households': 0, 'families': 0},
                     {'dong': 'B동', 'structure': '철근콘크리트'}]
        calls = []
        client = '''const client = {auth:{getSession:async()=>({data:{session:localStorage.getItem('jamsilsari-member-session') ? {user:{id:'11111111-1111-4111-8111-111111111111'},access_token:'fixture'} : null}})},
          from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{user_id:'11111111-1111-4111-8111-111111111111'}})})})}),
          functions:{invoke:async (name,{body})=>({data:await fetch('/fixture-register',{method:'POST',body:JSON.stringify(body)}).then(r=>r.json())})}};
          export const getClient = () => client;'''

        def serve(route):
            url = route.request.url
            path = urlsplit(url).path
            if not url.startswith(f'{BASE}/'):
                return route.abort()
            if path == '/jamsilsari/js/client.mjs':
                return route.fulfill(content_type='text/javascript', body=client)
            if path == '/js/config/appConfig.js':
                return route.fulfill(content_type='text/javascript', body='export const APP_CONFIG = {};')
            if path == '/fixture-register':
                data = route.request.post_data_json
                calls.append(data)
                unit = data['stage'] == 'unit'
                failed = unit and sum(call['stage'] == 'unit' for call in calls) % 2 == 1
                return route.fulfill(json={'buildings': buildings, 'selected': 0 if unit else None,
                    'units': [{'floor': 5, 'area': 38.4}] if unit and not failed else [],
                    **({'unitStatus':'timeout'} if failed else {}), 'ticket':'fixture', 'role':'customer',
                    'buildingCheckedAt':'2026-12-27T23:55:00Z',
                    **({'unitCheckedAt':'2026-12-28T00:00:00Z'} if unit and not failed else {})})
            asset = PUBLIC / path.lstrip('/')
            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                mime = {'.js':'text/javascript', '.mjs':'text/javascript', '.html':'text/html; charset=utf-8', '.css':'text/css'}
                return route.fulfill(path=asset, content_type=mime.get(asset.suffix))
            return route.abort()

        with sync_playwright() as api, api.chromium.launch(executable_path=CHROME,args=browser_args) as browser:
            for width in (360,390,1280):
                with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}, accept_downloads=True) as ctx:
                    calls.clear()
                    ctx.route('**/*',serve)
                    page = ctx.new_page()
                    page.set_default_timeout(6000)
                    page.goto(f'{BASE}/jamsilsari/building.html')
                    self.assertIn('building.html',page.locator('#building-login a').get_attribute('href'))
                    self.assertTrue(page.locator('#building-login').is_visible())
                    page.evaluate('localStorage.setItem("jamsilsari-member-session", JSON.stringify({user:{id:"11111111-1111-4111-8111-111111111111"}}))')
                    page.locator('#building-login a').click()
                    page.wait_for_url(f'{BASE}/jamsilsari/building.html')
                    page.goto(f'{BASE}/jamsilsari/request.html')
                    address = page.locator('input[name=address_text]')
                    address.fill('서울 송파구 삼전동 9999-9999')
                    self.assertTrue(page.locator('#help-address_text').inner_text().startswith('예:'))
                    extras = page.locator('.request-extras')
                    lookup = extras.locator('a[href="building.html"]')
                    notice = extras.get_by_text('조회하려면 로그인해야 해요.', exact=False)
                    self.assertFalse(lookup.is_visible())
                    self.assertFalse(notice.is_visible())
                    extras.locator('summary').click()
                    self.assertTrue(notice.is_visible())
                    lookup.click()
                    page.locator('#building-form').wait_for()
                    self.assertEqual(page.locator('#building-dong').input_value(), '삼전동')
                    self.assertEqual(page.locator('#building-lot').input_value(), '9999-9999')
                    page.locator('#building-unit').fill('9909호')
                    page.get_by_role('button',name='조회하기',exact=True).click()
                    choice = page.get_by_role('button',name='건물 1',exact=False)
                    self.assertTrue(choice.inner_text().startswith('건물 1, '))
                    choice.click()
                    page.locator('#stage-unit').filter(has_text='정부 서버가 늦어').wait_for()
                    self.assertTrue(page.locator('#building-result').is_visible())
                    rows_text = page.locator('#building-rows').inner_text()
                    self.assertIn('확인 안 됨', rows_text)
                    self.assertIn('건물 전체 7대', rows_text)
                    self.assertIn('공동주택(다세대주택)', rows_text)
                    page.locator('#retry-unit').click()
                    page.get_by_text('38.4㎡',exact=True).wait_for()
                    self.assertEqual('2026. 12. 28.', page.locator('#building-building-time').inner_text())
                    self.assertIn('2026. 12. 28. 오전 9:00', page.locator('#building-unit-time').inner_text())
                    self.assertEqual([call['stage'] for call in calls[-3:]],['building','unit','unit'])
                    self.assertEqual(calls[-1]['ticket'],'fixture')
                    self.assertTrue(page.evaluate('''async () => {
                      await document.fonts.ready;
                      return document.fonts.check('700 32px BuildingPrint','건축물대장 조회') &&
                        getComputedStyle(document.querySelector('h1')).fontFamily.startsWith('BuildingPrint');
                    }'''))
                    self.assertEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                    output_dir = os.environ.get('BUILDING_SHOT_DIR')
                    if output_dir and width in (390, 1280):
                        target = Path(output_dir)
                        target.mkdir(parents=True, exist_ok=True)
                        page.evaluate('window.scrollTo(0,0)')
                        page.screenshot(path=target / f'building-{width}.png', full_page=True)
                    with page.expect_download(timeout=20000) as handle:
                        page.get_by_role('button',name='PDF로 받기').click()
                    pdf = Path(handle.value.path()).read_bytes()
                    page.locator('#building-action-status').filter(has_text='PDF를 내려받았어요.').wait_for()
                    self.assertTrue(page.locator('#building-pdf').is_enabled())
                    self.assertTrue(pdf.startswith(b'%PDF-1.4'))
                    self.assertIn(b'/Count 1',pdf)
                    self.assertIn(b'/MediaBox [0 0 595.28 841.89]',pdf)
                    if output_dir and width == 390:
                        (Path(output_dir) / 'building-result.pdf').write_bytes(pdf)
                    if width == 390 and (output := os.environ.get('BUILDING_PDF_PREVIEW')):
                        Path(output).write_bytes(pdf[pdf.index(b'\xff\xd8'):pdf.rindex(b'\xff\xd9')+2])
                    page.get_by_role('button',name='이 집 내놓기').click()
                    page.locator('input[name=address_text]').wait_for()
                    self.assertEqual(page.locator('input[name=address_text]').input_value(),'서울 송파구 삼전동 9999-9999, A동')
                    self.assertEqual(page.locator('input[name=district]').input_value(), '삼전동')
                    self.assertEqual(page.locator('.request-extras[open] input[name=area_m2]').input_value(), '38.4')
                    self.assertNotIn('9999',page.url)
            ctx = browser.new_context()
            ctx.route('**/*',serve)
            page = ctx.new_page()
            page.goto(f'{BASE}/jamsilsari/request.html')
            page.locator('.request-extras summary').click()
            page.get_by_role('link',name='건물 정보 불러오기').wait_for()
            self.assertTrue(page.get_by_role('button',name='등록 요청 보내기').is_enabled())
            ctx.close()
