"""Read-only public visitor paths in Chromium with synthetic inventory."""
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from tests import test_form_input_browser as fixture


REPORT = 'reports/2027-01-01-samjeon-villa-monthly-rent-deposit.html'


@unittest.skipUnless(fixture.sync_playwright and Path(fixture.CHROME).is_file(), 'Chromium required')
class MainSiteVisitorBrowserTest(unittest.TestCase):
    def test_no_unused_listing_form_script(self):
        with fixture.sync_playwright() as pw, pw.chromium.launch(executable_path=fixture.CHROME, args=['--no-sandbox']) as browser:
            for width in (390, 1280):
                for path in ('index.html', 'contact.html'):
                    with self.subTest(width=width, path=path), browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block') as ctx:
                        fixture.FormInputBrowserTest().fixture(ctx)
                        page = ctx.new_page()
                        page.goto(f'{fixture.ORIGIN}/{path}', wait_until='networkidle')
                        resources = page.evaluate('''performance.getEntriesByType('resource')
                            .filter(r => r.decodedBodySize > 0)
                            .map(r => [new URL(r.name).pathname, r.decodedBodySize])''')
                        sizes = dict(resources)
                        print(width, path, len(resources), sum(sizes.values()),
                              {url: size for url, size in sizes.items() if url in (
                                  '/js/app.js', '/js/hooks/useAuth.js', '/js/vendor/supabase-2.45.4.min.js')}, flush=True)
                        self.assertEqual(page.locator('[data-listing-form]').count(), 0)
                        self.assertNotIn('/js/app.js', sizes)

    def test_visitor_paths(self):
        from playwright.sync_api import expect

        with fixture.sync_playwright() as pw, pw.chromium.launch(executable_path=fixture.CHROME, args=['--no-sandbox']) as browser:
            for width in (390, 1280):
                with browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block') as ctx:
                    fixture.FormInputBrowserTest().fixture(ctx)

                    def route(r):
                        url = urlsplit(r.request.url)
                        if url.hostname == '127.0.0.1' and r.request.method == 'GET':
                            if url.path == '/jamsilsari/':
                                return r.fulfill(path=fixture.PUBLIC / 'jamsilsari/index.html')
                            if url.path == '/rest/v1/listing_unavailable_periods':
                                return r.fulfill(json=[])
                        return r.fallback()

                    ctx.route('**/*', route)
                    page = ctx.new_page()
                    page.set_default_timeout(6000)

                    def open_page(path):
                        response = page.goto(f'{fixture.ORIGIN}/{path}')
                        assert response is not None
                        self.assertLess(response.status, 400, path)
                        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0, path)

                    def check_link(link, path, params=None, fragment=None):
                        link.click()
                        page.wait_for_url(lambda url: urlsplit(url).path == '/' + path and
                                          (fragment is None or urlsplit(url).fragment == fragment))
                        if params is not None:
                            self.assertEqual(parse_qs(urlsplit(page.url).query), params)
                        self.assertIsNone(page.evaluate('window.writes'))

                    with self.subTest(width=width, path='index.html'):
                        open_page('index.html')
                        toggle = page.locator('[data-journey-toggle]')
                        toggle.click()
                        expect(toggle).to_have_attribute('aria-pressed', 'true')
                        if width == 1280:
                            tools = page.get_by_role('link', name='계약 자료 찾기', exact=True)
                            self.assertGreaterEqual(tools.evaluate('e => e.offsetHeight'), 44)
                        self.assertGreaterEqual(toggle.evaluate('e => Math.min(e.offsetWidth,e.offsetHeight)'), 44)

                    with self.subTest(width=width, path='contact.html'):
                        open_page('contact.html')
                        expect(page.locator('.lr-contact-phone')).to_have_attribute('href', 'tel:050714025055')
                        direction = page.locator('.lr-mobile-actionbar').get_by_role('link', name='오시는 길') if width == 390 else page.locator('main').get_by_role('link', name='오시는 길', exact=True)
                        check_link(direction, 'contact.html', fragment='map')
                        expect(page.locator('#map')).to_be_in_viewport()
                        check_link(page.locator('main').get_by_role('link', name='글로 문의하기'), 'jamsilsari/inquiry.html')

                    with self.subTest(width=width, path=REPORT):
                        open_page(REPORT)
                        cta = page.locator('.lr-report-jamsilsari')
                        condition = cta.get_by_role('link', name='원하는 조건 남기기')
                        condition.click()
                        expect(page.locator('#seek-places [value=삼전동]')).to_be_checked()
                        open_page(REPORT)
                        expect(page.locator('main a[href^="tel:"]:visible').first).to_have_attribute('href', 'tel:050714025055')
                        bar = page.locator('.lr-mobile-actionbar' if width == 390 else '.lr-report-intent-actions')
                        check_link(bar.get_by_role('link', name='매물 보기' if width == 1280 else '매물보기'), 'jamsilsari/', {'district': ['삼전동']}, 'listings')

                    for slug, place in (('samjeon', '삼전동'), ('seokchon', '석촌동')):
                        with self.subTest(width=width, villa=slug):
                            open_page(f'villas/{slug}.html')
                            cta = page.locator('main .lr-cta')
                            check_link(cta.get_by_role('link', name='원하는 조건 남기기'), 'jamsilsari/seek.html', {'type': ['월세'], 'place': [place], 'from': ['villa']})
                            expect(page.locator(f'#seek-places [value={place}]')).to_be_checked()
                            open_page(f'villas/{slug}.html')
                            expect(cta.locator('a[href^="tel:"]')).to_have_attribute('href', 'tel:050714025055')
                            expect(page.locator('main .lr-actions a[href*="?district="]')).to_have_count(1)
                            check_link(page.get_by_role('link', name=f'{place} 매물 보기', exact=True), 'jamsilsari/', {'district': [place]})

                    with self.subTest(width=width, path='apartments/park-rio.html'):
                        open_page('apartments/park-rio.html')
                        check_link(page.locator('main .lr-cta').get_by_role('link', name='현재 매물 보기'), 'jamsilsari/', {'complex': ['park-rio']}, 'listings')
                        expect(page.locator('#results')).to_contain_text('원하는 조건 남기기')
                        check_link(page.locator('#results').get_by_role('link', name='원하는 조건 남기기'), 'jamsilsari/seek.html')
                        expect(page.locator('#seek-places [value=파크리오]')).to_be_checked()
                        open_page('apartments/helio-city.html')
                        check_link(page.locator('main .lr-cta').get_by_role('link', name='잠실살이 전체 매물 보기'), 'jamsilsari/', {}, 'listings')

                    with self.subTest(width=width, path='other assigned pages'):
                        open_page('listings.html')
                        page.wait_for_url('**/jamsilsari/#listings')
                        open_page('listing-detail.html')
                        check_link(page.locator('main').get_by_role('link', name='조건 남기기'), 'jamsilsari/seek.html')
                        open_page('insights.html')
                        check_link(page.get_by_role('link', name='근거를 포함한 전체 리포트'), 'reports/2025-12-30-market-report-seoul.html')
                        open_page('reports/2026-08-26-songpa-jeonse-monthly-rent-cost-guide.html')
                        check_link(page.locator('.lr-report-jamsilsari').get_by_role('link', name='원하는 조건 남기기'), 'jamsilsari/seek.html', {})
                        open_page('songpa-villa-prices.html')
                        check_link(page.locator('main a[href="villas/samjeon.html"]').first, 'villas/samjeon.html')
                        open_page('songpa-apartment-prices.html')
                        check_link(page.locator('main a[href="apartments/park-rio.html"]').first, 'apartments/park-rio.html')
                        open_page('corporate-buildings.html')
                        check_link(page.get_by_role('link', name='상세 조건 확인'), 'songpa-samgong-building.html')
                        check_link(page.get_by_role('link', name='삼공빌딩 문의 시작'), 'jamsilsari/inquiry.html')
                        open_page('songpa-short-term-rental.html')
                        expect(page.locator('[data-lease-request]')).to_be_visible()
                        check_link(page.locator('main a[href="#apply"]:visible').first, 'songpa-short-term-rental.html', fragment='apply')
                        start = page.locator('[name=startsOn]')
                        start.fill(start.get_attribute('min') or '')
                        expect(page.locator('[data-lease-quote]')).to_contain_text('690,000원')
                        self.assertGreaterEqual(start.evaluate('e => parseFloat(getComputedStyle(e).fontSize)'), 16)
                        self.assertIsNone(page.evaluate('window.writes'))
                        for path in ('songpa-short-term-rental-en.html', 'songpa-short-term-rental-ja.html',
                                     'short-term-rentals-en.html', 'short-term-rentals-ja.html'):
                            open_page(path)
