"""Render the migrated entry points with anonymous read fixtures and no real writes."""
import mimetypes
import os
from pathlib import Path
import unittest
from urllib.parse import parse_qs, urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

BASE = 'http://127.0.0.1'
CORPORATE = 'db000000-0000-4000-8000-000000000201'
SHORTSTAY = '3c04f5dd-dcb3-46ca-9332-e7cde6f9b421'
SAMGONG = '4b2080fa-ebc5-4363-a801-ca1be33add3e'
CONTRAST = r'''el => {
  const rgba = c => (c.match(/[\d.]+/g) || []).map(Number);
  const composite = (c, b) => b.map((x,i) => c[i]*(c[3]??1) + x*(1-(c[3]??1)));
  const light = c => c.map(v => v / 255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
    .reduce((sum,v,i) => sum + v*[.2126,.7152,.0722][i],0);
  const layers = [];
  for (let x = el; x; x = x.parentElement) layers.unshift(rgba(getComputedStyle(x).backgroundColor));
  const bg = layers.reduce((base,c) => composite(c,base),[255,255,255]);
  const l = [light(bg), light(composite(rgba(getComputedStyle(el).color),bg))].sort((a,b)=>b-a);
  return (l[0]+.05)/(l[1]+.05);
}'''


@unittest.skipUnless(CHROME and sync_playwright, 'Playwright and Chromium are required')
class MoveListingRoutesBrowserTest(unittest.TestCase):
    def test_routes_and_changed_controls(self):
        from playwright.sync_api import expect

        corporate = dict(id=CORPORATE, title='가상 용산 사옥', district='용산구', price=2340000,
                         property_type='사옥 매매', last_verified_at='2024-12-20T00:00:00Z')
        shortstay = dict(id=SHORTSTAY, title='가상 단기임대', price=59, property_type='단기임대')
        closed = False

        def serve(route):
            req = route.request
            parsed = urlsplit(req.url)
            path = parsed.path
            cors = {'access-control-allow-origin': '*'}
            if req.method not in ('GET', 'HEAD'):
                return route.fulfill(status=204, headers=cors)
            if path == '/rest/v1/property_listings':
                query = parse_qs(parsed.query)
                target = query.get('id', [''])[0]
                data = [shortstay] if target == 'eq.' + SHORTSTAY else [] if closed else [corporate]
                return route.fulfill(json=data, headers=cors)
            if path.startswith('/rest/v1/'):
                return route.fulfill(json=[], headers=cors)
            if parsed.hostname != '127.0.0.1':
                return route.abort()
            asset = (PUBLIC / path.lstrip('/')).resolve()
            if path.endswith('/'):
                asset /= 'index.html'
            if not asset.is_file() or not asset.is_relative_to(PUBLIC):
                return route.fulfill(status=404)
            mime = 'text/javascript' if asset.suffix in ('.js', '.mjs') else mimetypes.guess_type(asset)[0]
            return route.fulfill(path=asset, content_type='text/html; charset=utf-8' if mime == 'text/html' else mime)

        with sync_playwright() as runtime, runtime.chromium.launch(executable_path=CHROME) as browser:
            for width in (360, 390, 1280):
                with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}, locale='ko-KR') as ctx:
                    ctx.route('**/*', serve)
                    page = ctx.new_page()
                    page.set_default_timeout(7000)
                    closed = False
                    audit = []

                    def capture(name, selectors):
                        overflow = page.evaluate('document.documentElement.scrollWidth - innerWidth')
                        self.assertEqual(overflow, 0, name)
                        for selector in selectors:
                            link = page.locator(selector).first
                            expect(link).to_be_visible()
                            box = link.bounding_box()
                            size = min(box['width'], box['height'])
                            contrast = link.evaluate(CONTRAST)
                            audit.append((name, round(size, 2), round(contrast, 2)))
                        if out := os.environ.get('OPEN_AD_CAPTURE_DIR'):
                            Path(out).mkdir(parents=True, exist_ok=True)
                            page.screenshot(path=Path(out) / f'{name}-{width}.png', full_page=True, animations='disabled')

                    page.goto(BASE + '/index.html')
                    capture('home-routes', ('#listings .lr-btn[href="jamsilsari/#listings"]',))
                    if width < 720:
                        menu = page.locator('.lr-hamburger').bounding_box()
                        self.assertGreaterEqual(round(min(menu['width'], menu['height']), 2), 44)
                        page.locator('.lr-hamburger').click()
                    for link in page.locator('.lr-nav a:visible').all():
                        self.assertGreaterEqual(round(link.bounding_box()['height'], 2), 44)
                    capture('home-menu', ('.lr-nav a[href="jamsilsari/"]',))
                    page.goto(BASE + '/contact.html')
                    expect(page.locator('a.lr-contact-phone')).to_be_visible()
                    for selector in ('#map .lr-map-card__footer .lr-link', '.lr-brand a'):
                        box = page.locator(selector).bounding_box()
                        self.assertGreaterEqual(round(min(box['width'], box['height']), 2), 44)
                    for text in page.locator('.lr-contact-visit dt, #map .lr-lead').all():
                        self.assertGreaterEqual(text.evaluate('el => parseFloat(getComputedStyle(el).fontSize)'), 15)
                    capture('contact-routes', ('a[href="jamsilsari/seek.html"]', 'a[href="jamsilsari/request.html"]'))
                    page.goto(BASE + '/corporate-buildings.html#featured-building')
                    card = page.locator('[data-yongsan-listing]')
                    expect(card.locator('a')).to_have_attribute('href', 'listing-detail.html?id=' + CORPORATE)
                    expect(card.locator('[data-yongsan-price]')).to_contain_text('234억')
                    capture('corporate-routes', ('[data-yongsan-listing] a',))
                    card.locator('a').click()
                    expect(page.locator('[data-detail-info]')).to_contain_text('234억')
                    closed = True
                    page.goto(BASE + '/corporate-buildings.html')
                    expect(card).to_be_hidden()
                    page.goto(BASE + '/listing-detail.html?id=' + SAMGONG)
                    page.wait_for_url('**/songpa-samgong-building.html')
                    page.goto(BASE + '/listing-detail.html?id=' + SHORTSTAY)
                    expect(page.locator('[data-detail-title]')).to_have_text(shortstay['title'])
                    page.goto(BASE + '/songpa-short-term-rental.html')
                    fallback = '.shortstay-price__actions a[href="jamsilsari/listing.html?id=' + SHORTSTAY + '#ask"]'
                    capture('shortstay-fallback', (fallback,))
                    for name, size, contrast in audit:
                        self.assertGreaterEqual(size, 44, (width, name, audit))
                        self.assertGreaterEqual(contrast, 4.5, (width, name, audit))
            with browser.new_context(java_script_enabled=False) as ctx:
                ctx.route('**/*', serve)
                page = ctx.new_page()
                page.goto(BASE + '/listings.html')
                page.wait_for_url('**/jamsilsari/#listings')
