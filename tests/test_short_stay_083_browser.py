"""Public short-stay journey in real Chromium; every backend request is intercepted."""
import mimetypes
import re
import os
from pathlib import Path
import unittest
from urllib.parse import parse_qs, urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright
from tests.test_move_listing_routes_browser import BASE, SHORTSTAY


@unittest.skipUnless(CHROME and sync_playwright, 'Playwright and Chromium are required')
class ShortStay083Browser(unittest.TestCase):
    def test_publication_routing_and_weekly_display(self):
        from playwright.sync_api import expect
        from datetime import datetime, timezone
        stamp = datetime.now(timezone.utc).isoformat()
        second = 'db000000-0000-4000-8000-000000000083'
        legal = dict(location='방이동 9999-1', use='다세대주택', area=42, floor=2, total_floors=4, move_in='2005-05-06', rooms=2,
                     baths=1, approved_on='2001-02-03', parking=1, parking_basis=None, direction='남향', direction_basis='거실',
                     weekly_rent=59, weekly_fee=10, deposit=33, cleaning_fee=20, minimum_weeks=1,
                     weekly_fee_items={'인터넷·TV': 2, '공용부 청소': 3, '건물 공용 관리': 5})
        verifications = [dict(listing_id=id_, tier='ad_unconfirmed', publication_stage=None, listing_scope='unknown',
                              verified_at=stamp, transaction_type='단기임대', legal_display={**legal, 'weekly_rent': rent})
                         for id_, rent in ((SHORTSTAY, 59), (second, 65))]
        listings = [dict(id=id_, title=title, price=999, monthly_rent=999, property_type='단기임대', images=[])
                    for id_, title in ((SHORTSTAY, '가상 주 임대 A'), (second, '가상 주 임대 B'))]
        published = True

        def serve(route):
            req = route.request
            url = urlsplit(req.url)
            path = url.path
            cors = {'access-control-allow-origin': '*'}
            if path == '/rest/v1/rpc/pf_visit_enabled' and req.method in ('GET', 'POST'):
                return route.fulfill(json=True, headers=cors)
            if req.method not in ('GET', 'HEAD'):
                return route.fulfill(status=204, headers=cors)
            if path.startswith('/rest/v1/'):
                table = path.rsplit('/', 1)[-1]
                query = parse_qs(url.query)
                rows = {'pf_public_listing_verifications_h1': verifications if published else [], 'property_listings': listings}.get(table, [])
                for key in ('id', 'listing_id'):
                    if key not in query or not rows:
                        continue
                    op, _, value = query[key][0].partition('.')
                    if op == 'eq':
                        rows = [r for r in rows if r[key] == value]
                    elif op == 'gt':
                        rows = [r for r in rows if r[key] > value]
                if 'vnd.pgrst.object' in req.headers.get('accept', ''):
                    rows = rows[0] if len(rows) else None
                return route.fulfill(json=rows, headers=cors)
            if url.hostname != '127.0.0.1':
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
                with self.subTest(width=width), browser.new_context(viewport={'width':width, 'height':900}, locale='ko-KR') as ctx:
                    ctx.route('**/*', serve)
                    page = ctx.new_page()
                    page.set_default_timeout(6000)
                    published = True

                    def shot(name, selector=None):
                        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0, name)
                        if output := os.getenv('SHORT_STAY_083_CAPTURE_DIR'):
                            Path(output).mkdir(parents=True, exist_ok=True)
                            path = Path(output) / f'{name}-{width}.png'
                            if selector:
                                page.locator(selector).first.screenshot(path=path, animations='disabled')
                            else:
                                page.screenshot(path=path, full_page=True, animations='disabled')

                    page.goto(BASE + f'/listing-detail.html?id={SHORTSTAY}')
                    page.wait_for_url(f'**/jamsilsari/listing.html?id={SHORTSTAY}')
                    expect(page.locator('#detail .price').first).to_have_text('주 59만원')
                    for value in ('20만원 (계약당 1회)', '33만원', '1주', '1대 (기준 확인 필요)'):
                        expect(page.get_by_text(value, exact=True).first).to_be_visible()
                    expect(page.locator('.stay-from')).to_have_text('즉시입주')
                    page.locator('.stay-calendar__day--open button').last.click()
                    page.get_by_role('button', name='2주', exact=True).click()
                    expect(page.locator('.stay-result')).to_contain_text('임대료와 관리비 138만원, 청소비 20만원, 합해서 158만원')
                    expect(page.get_by_role('link', name='이 날짜로 입주 신청')).to_have_attribute('href', re.compile(r'songpa-short-term-rental\.html\?start=\d{4}-\d\d-\d\d&weeks=2#apply'))
                    shot('detail', '#detail')
                    expect(page.locator('.visit-detail-actions').get_by_role('link', name='입주 신청')).to_have_attribute('href', '#stay-dates')
                    page.get_by_role('link', name='이 날짜로 입주 신청').click()
                    expect(page.locator('[data-lease-quote]')).to_contain_text('14일(2주)')
                    page.goto(BASE + f'/jamsilsari/visit.html?id={SHORTSTAY}')
                    expect(page.locator('#visit-summary strong')).to_have_text('단기임대 주 59만원')
                    shot('visit')
                    page.goto(BASE + '/jamsilsari/?type=단기임대&sort=price#listings')
                    expect(page.locator('#results .price')).to_have_text(['주 59만원', '주 65만원'])
                    shot('cards', '#results')
                    favorites = page.locator('#results .fav')
                    expect(favorites).to_have_count(2)
                    for button in favorites.all():
                        button.click()
                        expect(button).to_have_attribute('aria-pressed', 'true')
                    page.goto(BASE + '/jamsilsari/me.html')
                    expect(page.locator('#favorites [data-compare]')).to_have_count(2)
                    for button in page.locator('#favorites [data-compare]').all():
                        button.click()
                    compare = page.get_by_role('region', name='고른 매물 비교 표')
                    expect(compare).to_contain_text('단기임대 주 59만원')
                    expect(compare).to_contain_text('단기임대 주 65만원')
                    shot('compare')
                    page.goto(BASE + '/jamsilsari/?type=월세&sort=price#listings')
                    expect(page.locator('#results')).to_contain_text('조건에 맞는 매물이 없습니다')
                    page.goto(BASE + '/songpa-short-term-rental.html')
                    expect(page.locator(f'.shortstay-price__actions a[href="contact.html?from=jamsilsari&listingId={SHORTSTAY}#inquiry-options"]')).to_be_visible()
                    shot('landing')

            with browser.new_context(viewport={'width':1280, 'height':900}, locale='ko-KR') as ctx:
                ctx.route('**/*', serve)
                page = ctx.new_page()
                published = True
                page.goto(BASE + '/songpa-short-term-rental-en.html')
                page.locator('[data-shortstay-inquiry]').first.click()
                expect(page.locator('.lr-inquiry-chat__listing-context')).to_contain_text('Bangi-dong')
                page.goto(BASE + '/songpa-short-term-rental-ja.html')
                page.locator('.shortstay-price__actions a[href="contact.html#inquiry-options"]').click()
                page.wait_for_url('**/contact.html#inquiry-options')
