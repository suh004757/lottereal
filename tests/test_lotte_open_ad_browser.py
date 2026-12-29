"""Exercise actual Lotte and Jamsilsari pages with isolated, synthetic REST data."""
from datetime import datetime, timezone
import mimetypes
import os
from pathlib import Path
import tempfile
import unittest
from urllib.parse import urlsplit

from tests.test_international_browser_e2e import CHROME, PUBLIC, sync_playwright

BASE = 'http://127.0.0.1'
ID = 'db000000-0000-4000-8000-000000000071'
TITLE = '가상동 빌라 월세'
LABEL = '집주인이나 중개사 재확인 필요'
UNKNOWN = '매물 확인 상태를 불러오지 못했습니다'


@unittest.skipUnless(CHROME and sync_playwright, 'Playwright and Chromium are required')
class LotteOpenAdBrowserTest(unittest.TestCase):
    def test_both_sites(self):
        from playwright.sync_api import expect
        stamp = datetime.now(timezone.utc).isoformat()
        item = dict(id=ID,title=TITLE,address='가상동 9999-1234',price=52,deposit=1200,monthly_rent=52,
                    property_type='월세',created_at=stamp,images=[])
        display = dict(location=item['address'],use='다세대주택',area=41.25,floor=3,total_floors=6,
                       move_in='즉시',rooms=2,baths=1,approved_on='2015-03-10',parking=0,parking_basis='세대당',
                       fee=0,fee_basis='관리비 없음',direction='남향',direction_basis='거실',deposit=1200,rent=52)
        with tempfile.TemporaryDirectory(prefix='open-ad-browser-') as home, sync_playwright() as runtime:
            with runtime.chromium.launch(executable_path=CHROME,
                 args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-crash-reporter'],
                 env={'HOME':home,'XDG_CONFIG_HOME':home,'XDG_CACHE_HOME':home}) as browser:
                for width in (360,390,1280):
                    with self.subTest(width=width), browser.new_context(viewport={'width':width,'height':900}) as ctx:
                        state = 'pending'
                        def serve(route):
                            url = urlsplit(route.request.url)
                            path = url.path
                            if path.startswith('/rest/v1/'):
                                table = path.rsplit('/',1)[-1]
                                if table == 'pf_public_listing_verifications_h1':
                                    if state == 'failure':
                                        return route.fulfill(status=503,json={'code':'fixture_outage'})
                                    data = [] if state=='expired' else [dict(listing_id=ID,tier='owner_listed' if state=='confirmed' else 'ad_unconfirmed',
                                        publication_stage='owner_confirmed' if state=='confirmed' else 'ad_unconfirmed',
                                        verified_at=stamp,transaction_type='월세',legal_display=display,
                                        imported_field_provenance={'total_floors':{'source':'국토교통부 건축물대장','observed_on':stamp[:10]}})]
                                else:
                                    data = [item] if table=='property_listings' and state!='expired' else []
                                if 'vnd.pgrst.object' in route.request.headers.get('accept',''):
                                    data = data[0] if data else None
                                return route.fulfill(json=data,headers={'access-control-allow-origin':'*'})
                            if not route.request.url.startswith(BASE+'/'):
                                return route.abort()
                            if path == '/capture-font.otf' and (font := os.environ.get('OPEN_AD_CAPTURE_KOREAN_FONT')):
                                return route.fulfill(path=font,content_type='font/otf')
                            asset = PUBLIC / path.lstrip('/')
                            if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
                                kind = 'text/javascript' if asset.suffix in ('.js','.mjs') else mimetypes.guess_type(path)[0]
                                return route.fulfill(path=asset,content_type='text/html; charset=utf-8' if kind=='text/html' else kind)
                            return route.abort()
                        ctx.route('**/*',serve)
                        page = ctx.new_page()
                        page.set_default_timeout(7000)
                        def capture(name, selector):
                            if not (output := os.environ.get('OPEN_AD_CAPTURE_DIR')):
                                return
                            if os.environ.get('OPEN_AD_CAPTURE_KOREAN_FONT'):
                                page.evaluate('''async () => {
                                  document.fonts.add(await new FontFace('Fixture Korean','url(/capture-font.otf)').load());
                                  document.querySelectorAll('body,body *').forEach(el => el.style.fontFamily='Fixture Korean,sans-serif');
                                }''')
                            Path(output).mkdir(parents=True,exist_ok=True)
                            page.locator(selector).first.screenshot(path=Path(output) / f'{name}-{width}.png')
                        page.goto(f'{BASE}/jamsilsari/listing.html?id={ID}')
                        expect(page.get_by_text(LABEL,exact=True).first).to_be_visible()
                        expect(page.get_by_text('건축물대장 기준',exact=True)).to_be_visible()
                        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                        capture('jamsilsari-open-ad','main')

                        for state in ('pending','confirmed','failure'):
                            for name,path in [('list','listings.html'),('detail',f'listing-detail.html?id={ID}')]:
                                page.goto(f'{BASE}/{path}')
                                expect(page.get_by_role('heading',name=TITLE,exact=True)).to_be_visible()
                                badge = page.get_by_text(LABEL,exact=True)
                                fallback = page.get_by_text(UNKNOWN,exact=True)
                                if state == 'pending':
                                    expect(badge).to_be_visible()
                                    expect(page.get_by_text('우리 사무소가 지금 광고하고 있는 매물입니다.',exact=False)).to_be_visible()
                                    if name == 'detail':
                                        facts = page.locator('dl',has=page.get_by_text('전용면적',exact=True))
                                        expect(facts).to_have_css('display','block')
                                        self.assertGreaterEqual(facts.locator('dd').first.evaluate('e => e.clientWidth'),120)
                                        for text in ('41.25㎡','3층 / 총 6층','관리비 없음','입주가능일','즉시'):
                                            expect(facts.get_by_text(text,exact=True)).to_be_visible()
                                    capture(f'lotte-{name}-open-ad','main' if name=='detail' else '.lr-listing-freshness')
                                else:
                                    expect(badge).to_have_count(0)
                                if state == 'failure':
                                    expect(fallback).to_be_visible()
                                    self.assertNotIn('즉시 입주 가능',page.locator('main').inner_text())
                                else:
                                    expect(fallback).to_have_count(0)
                                self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                        state = 'expired'
                        for path in ('listings.html',f'listing-detail.html?id={ID}',f'jamsilsari/listing.html?id={ID}'):
                            page.goto(f'{BASE}/{path}')
                            expect(page.get_by_role('heading',name=TITLE,exact=True)).to_have_count(0)
                            expect(page.get_by_text(LABEL,exact=True)).to_have_count(0)
