"""Exercise the real admin form and paste module without auth or a backend."""
import os
import re
import unittest
from pathlib import Path
from urllib.parse import urlsplit

try:
    from playwright.sync_api import expect, sync_playwright  # type: ignore[reportMissingImports]
except ImportError:
    expect = sync_playwright = None

PUBLIC = Path(__file__).resolve().parents[1] / 'public'
BASE = 'http://127.0.0.1'


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class AdminListingPasteBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert sync_playwright is not None
        cls.playwright = sync_playwright().start()
        executable = os.environ.get('LOTTEREAL_E2E_CHROME')
        if not Path(executable or cls.playwright.chromium.executable_path).is_file():
            cls.playwright.stop()
            raise unittest.SkipTest('Chromium is required')
        cls.browser = cls.playwright.chromium.launch(executable_path=executable, args=['--no-sandbox', '--disable-dev-shm-usage'])
        cls.html = (PUBLIC / 'admin/dashboard.html').read_text()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()


    def test_paste_and_review_at_both_widths(self):
        for width in (390, 1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width': width, 'height': 900}) as context:
                self.exercise(context, width)

    def exercise(self, context, width):
        assert expect is not None
        page = context.new_page()
        errors, requests = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: requests.append((request.method, request.url)))

        # Serve only the real form markup, without the admin bootstrap or auth.
        match = re.search(r'<section id="unifiedListingEditor"[\s\S]+?</section>(?=\s*<script)', self.html)
        assert match is not None
        styles = re.findall(r'<link rel="stylesheet" href="\.\./([^"]+)">', self.html)
        font = os.environ.get('LISTING_PASTE_SCREENSHOT_FONT')
        fixture = ('<!doctype html><html lang="ko"><meta charset="utf-8">'
                   '<meta name="viewport" content="width=device-width, initial-scale=1">'
                   + ''.join(f'<link rel="stylesheet" href="/{style}">' for style in styles)
                   + '<body class="admin-dashboard-shell"><aside class="admin-sidebar"></aside>'
                   + '<main class="admin-main"><div id="properties-section" class="admin-section active">'
                   + match.group().replace('class="admin-listing-editor" aria-labelledby="modalTitle" hidden',
                                           'class="admin-listing-editor active" aria-labelledby="modalTitle"', 1)
                   + '</div></main></body></html>')
        if font:
            fixture = fixture.replace('<body', '<style>@font-face{font-family:FixtureKR;src:url(/fixture.ttf)}'
                                      'body.admin-dashboard-shell,body.admin-dashboard-shell #unifiedListingEditor *'
                                      '{font-family:FixtureKR,sans-serif!important}</style><body', 1)
        url = f'{BASE}/admin/paste-fixture.html'
        def serve(route):
            target = route.request.url
            asset = PUBLIC / urlsplit(target).path.lstrip('/')
            if target == url:
                route.fulfill(content_type='text/html; charset=utf-8', body=fixture)
            elif font and target == f'{BASE}/fixture.ttf':
                route.fulfill(path=font, content_type='font/ttf')
            elif target.startswith(f'{BASE}/') and asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                kind = {'.mjs':'text/javascript', '.css':'text/css', '.json':'application/json'}.get(asset.suffix)
                route.fulfill(path=asset, content_type=kind)
            else:
                route.abort()
        context.route('**/*', serve)
        page.goto(url)
        page.evaluate('document.fonts.ready')
        page.evaluate('''async () => {
          const {mountListingSteps} = await import('/js/adminListingSteps.mjs');
          const {mountListingPaste} = await import('/js/adminListingPaste.mjs');
          const form = document.querySelector('#unifiedListingForm');
          const steps = mountListingSteps(form);
          const field = name => form.elements.namedItem(name);
          field('listingChannel').value = 'jamsilsari';
          document.querySelector('[data-legal-house]').hidden = false;
          document.querySelector('[data-publication-fee-fields]').hidden = false;
          mountListingPaste(form, {
            focusField: name => steps.focusError({[name]: true}),
            refresh() {
              const monthly = field('transactionType').value === '월세';
              for (const selector of ['#depositField', '#monthlyRentField']) form.querySelector(selector).hidden = !monthly;
              form.querySelector('#priceField').hidden = monthly;
              form.querySelector('[data-move-in-date]').hidden = field('move_in_mode').value !== 'date';
              steps.update(Object.fromEntries(new FormData(form)));
            },
            complete: () => steps.show(1,true),
          });
          field('title').value = '직원이 적은 제목';
          steps.show(0);
        }''')
        summary = page.get_by_text('가지고 있는 글이 있으면 붙여 넣으세요', exact=True)
        expect(summary).to_be_visible()
        source = page.get_by_role('textbox', name='매물 글')
        source.fill('엘스 33평 전세 11억 5천 15층 남향 3월초 입주 주차1대')
        fill = page.get_by_role('button', name='읽어서 채우기')
        requests.clear()
        fill.click()
        status = page.locator('[data-paste-status]')
        expect(status).to_have_text('채운 칸 8개')
        expect(page.locator('[data-paste-summary]')).to_contain_text('글에서 8칸을 채웠어요')
        expect(page.locator('[name="price"]')).to_have_value('115000')
        self.assertEqual(page.locator('[name="price"]').evaluate('el => getComputedStyle(el).borderTopStyle'), 'dashed')
        self.assertTrue(page.locator('[data-paste-review]').is_visible())
        expect(page.locator('[data-paste-filled]')).to_contain_text('11억 5,000만원')
        expect(page.locator('[data-paste-notes] li')).to_have_count(2)
        screenshot_dir = os.environ.get('LISTING_PASTE_SCREENSHOTS')
        if screenshot_dir:
            page.screenshot(path=Path(screenshot_dir) / f'listing-paste-{width}.png')
        page.get_by_role('button', name=re.compile('33평')).click()
        expect(page.locator('[name="area"]')).to_be_focused()
        expect(page.locator('[name="area"]')).to_have_value('')
        expect(page.get_by_role('textbox', name=re.compile('매물 이름'))).to_have_value('직원이 적은 제목')
        expect(page.locator('[name="move_in_mode"]')).to_have_value('')
        form = page.locator('#unifiedListingForm')
        form.evaluate('el => el.reset()')
        page.get_by_role('button', name='1. 시작').click()
        source.fill('트리지움 매매 24억 전용 59 2027년 3월 15일 입주 101동 0000호 연락처 010-0000-0000 출입 번호 #0000* 급매')
        fill.click()
        expect(page.get_by_text('전화번호, 상세 동·호수, 출입 번호가 공개되지 않게 뺐어요.')).to_be_visible()
        expect(page.locator('[name="move_in_mode"]')).to_have_value('date')
        expect(page.locator('[name="move_in_date"]')).to_have_value('2027-03-15')
        self.assertNotRegex(page.locator('[name="description"]').input_value(), r'0000|010-|급매')
        self.assertNotRegex(page.locator('[name="title"]').input_value(), r'0000|010-|급매')
        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), width)
        self.assertEqual(errors, [])
        self.assertEqual(requests, [('GET', f'{BASE}/jamsilsari/data/complexes.json')])
