"""One browser journey for both private editors, with synthetic replies only."""
import unittest
from os import environ
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC
from tests.test_international_browser_e2e import CHROME, sync_playwright


@unittest.skipUnless(sync_playwright and CHROME, 'Playwright and Chromium required')
class BuildingRegisterBrowserTest(unittest.TestCase):
    def test_private_editors_at_mobile_and_desktop_widths(self):
        requests = []
        fake_invoke = '''async (name,{body}) => {
          const res = await fetch('/fake-register/' + name,{method:'POST',body:JSON.stringify(body)});
          return res.ok ? {data:await res.json()} : {error:{context:res}};
        }'''
        admin = Path(__file__).with_name('listing_dashboard_fixture.mjs').read_text(encoding='utf8')
        office = f'''
          const session = {{user:{{id:'00000000-0000-4000-8000-000000000062'}},access_token:'office-fixture'}};
          const client = {{auth:{{onAuthStateChange() {{}},getSession:async()=>({{data:{{session}}}})}},
            functions:{{invoke:{fake_invoke}}},rpc:async name=>({{data:name==='member_my_office_context'
              ? {{office_id:session.user.id,role:'대표'}} : []}})}};
          export const getClient = () => client;
          export const officeInviteClient = () => client;
        '''
        buildings = [
            {'name': '가' * 230, 'dong': 'A동', 'mainUse': '아파트', 'aboveFloors': 5, 'approvalDate': '2024-02-29', 'parking': 13},
            {'name': '시험 두 번째 건물', 'dong': 'B동', 'mainUse': '아파트', 'aboveFloors': 9, 'parking': '대장에 없음'},
        ]

        def serve(route):
            url = route.request.url
            path = urlsplit(url).path
            if not url.startswith(f'{BASE}/'):
                return route.abort()
            if path == '/js/services/authService.js':
                return route.fulfill(content_type='text/javascript', body="export * from '../config/supabaseConfig.js';")
            if path == '/js/config/supabaseConfig.js':
                return route.fulfill(content_type='text/javascript', body=admin + '\nclient.functions = {invoke:' + fake_invoke + '};')
            if path == '/jamsilsari/js/client.mjs':
                return route.fulfill(content_type='text/javascript', body=office)
            if path == '/fake-register/building-register':
                request = route.request.post_data_json
                requests.append(request)
                if request.get('unit') == '9999':
                    return route.fulfill(status=503, json={'error': 'preparing'})
                picked = request.get('buildingIndex')
                return route.fulfill(json={'buildings': buildings, 'selected': picked,
                                           'units': [{'floor': 2, 'area': 31.2}, {'floor': 3, 'area': 22.1}] if picked == 0 else []})
            asset = PUBLIC / path.lstrip('/')
            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                mime = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html; charset=utf-8',
                        '.json': 'application/json', '.css': 'text/css'}
                return route.fulfill(path=asset, content_type=mime.get(asset.suffix))
            return route.abort()

        with TemporaryDirectory() as home, sync_playwright() as api, api.chromium.launch(
                executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-crash-reporter'],
                env={'HOME': home, 'XDG_CONFIG_HOME': home, 'XDG_CACHE_HOME': home,
                     **{key: environ[key] for key in ('FONTCONFIG_FILE',) if key in environ}}) as browser:
            for is_admin in (True, False):
                with self.subTest(admin=is_admin), browser.new_context(viewport={'width': 360, 'height': 900}) as context:
                    context.route('**/*', serve)
                    page = context.new_page()
                    page.set_default_timeout(20000)
                    page.goto(f'{BASE}/' + ('admin/dashboard.html#properties' if is_admin else 'jamsilsari/office.html'))
                    if is_admin:
                        page.keyboard.press('Escape')
                        page.locator('.shared-admin-nav__add').click()
                        form = page.locator('#unifiedListingEditor form')
                        form.get_by_role('button', name='글 없이 직접 적기').click()
                    else:
                        page.get_by_role('button', name='매물 올리기', exact=True).first.click()
                        form = page.locator('form[aria-labelledby="office-draft-heading"]')
                    field = lambda name: form.locator(f'[name="{name}"]')
                    field('address' if is_admin else 'location').fill('서울 송파구 잠실동 산 9999-9999')
                    field('total_floors').fill('7')
                    field('direction').evaluate("node => {node.value = '남향';}")
                    field('rooms').evaluate("node => {node.value = '4';}")
                    unit = form.get_by_label('호수 (조회에만 쓰고 손님에게 보이지 않아요)')
                    unit.fill('9909')
                    lookup = form.get_by_role('button', name='건축물대장에서 채우기')
                    # Leaving the unit field is enough; the button stays for retries.
                    unit.press('Tab')
                    form.get_by_text('이 지번에 건물이 여러 개 있어요.', exact=False).wait_for()
                    self.assertEqual(field('approved_on').input_value(), '')
                    self.assertEqual(field('total_floors').input_value(), '7')
                    choose = form.get_by_role('button', name='건물 1:', exact=False)
                    for width in (360, 390, 1280):
                        page.set_viewport_size({'width': width, 'height': 900})
                        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)
                        self.assertGreaterEqual(choose.bounding_box()['height'], 44)
                        self.assertGreaterEqual(lookup.bounding_box()['height'], 44)
                    choose.click()
                    form.get_by_text('대장에는 5층으로 나와요.').wait_for()
                    self.assertEqual(field('total_floors').input_value(), '7')
                    self.assertEqual(field('approved_on').input_value(), '2024-02-29')
                    self.assertEqual(field('parking').input_value(), '13')
                    self.assertEqual(field('parking_basis').input_value(), '건축물대장상 총')
                    self.assertEqual(field('area').input_value(), '')
                    self.assertEqual(field('direction').input_value(), '남향')
                    self.assertEqual(field('rooms').input_value(), '4')
                    swap = form.get_by_role('button', name='대장 값으로 바꾸기')
                    self.assertGreaterEqual(swap.bounding_box()['height'], 44)
                    swap.click()
                    self.assertEqual(field('total_floors').input_value(), '5')
                    form.get_by_role('button', name='3층, 22.1㎡', exact=True).click()
                    self.assertEqual(field('area').input_value(), '22.1')
                    self.assertEqual(field('floor').input_value(), '3')
                    summary = form.locator('summary').filter(has_text='전용면적: 22.1㎡')
                    summary.wait_for()
                    self.assertFalse(field('area').is_visible())
                    summary.focus()
                    page.keyboard.press('Enter')
                    self.assertTrue(field('area').is_visible())
                    field('area').fill('25')
                    edited = form.locator('summary').filter(has_text='전용면적: 직접 고친 값')
                    self.assertNotIn('건축물대장', edited.inner_text())
                    form.locator('summary').filter(has_text='해당 층: 3층').click()
                    note = field('floor').locator('..').get_by_text('건축물대장에서 가져왔어요', exact=True)
                    note.wait_for()
                    for node in (note, lookup):
                        ratio = node.evaluate(r'''el => {
                          const style = getComputedStyle(el);
                          const luminance = value => value.match(/\d+/g).slice(0,3).map(s => +s/255)
                            .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
                            .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
                          const p = [luminance(style.color),luminance(style.backgroundColor)].sort((a,b)=>b-a);
                          return (p[0]+.05)/(p[1]+.05);
                        }''')
                        self.assertGreaterEqual(ratio, 4.5)
                    self.assertNotIn('9909', form.evaluate('form => JSON.stringify([...new FormData(form)])'))
                    if is_admin:
                        draft = page.evaluate("localStorage.getItem('admin-new-listing-v1')")
                        self.assertIsNotNone(draft)
                        self.assertNotIn('9909', draft)
                    unit.fill('9999')
                    lookup.click()
                    form.get_by_text('건축물대장 조회는 준비 중이에요.', exact=False).wait_for()
                    field('total_floors').fill('8')
                    self.assertEqual(field('total_floors').input_value(), '8')
        self.assertEqual(requests, [{'dong': '잠실동', 'lot': '산 9999-9999', 'unit': '9909'},
                                    {'dong': '잠실동', 'lot': '산 9999-9999', 'unit': '9909', 'buildingIndex': 0, 'buildingDong': 'A동'},
                                    {'dong': '잠실동', 'lot': '산 9999-9999', 'unit': '9999'}] * 2)
