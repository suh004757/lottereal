#!/usr/bin/env python3
"""Click the actual public pages in local Chromium. All backend data is synthetic."""
import argparse
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from functools import partial
from pathlib import Path
from threading import Thread
from time import monotonic
from urllib.parse import urlencode, urlparse

PUBLIC = Path(__file__).resolve().parents[1] / 'public'


def listing_id(i):
    return f'00000000-0000-4000-8000-{i:012d}'


def fixtures():
    listings, verifications = [], []
    for i in range(30):
        kind = ('매매', '전세', '월세')[i % 3]
        name, dong = ('잠실엘스', '잠실동') if i < 21 else ('파크리오', '신천동')
        legal = dict(location=f'서울 송파구 {dong} 100 {name}', use='공동주택', area=84.91,
                     floor=5 + i % 8, total_floors=26, move_in='즉시' if i % 2 == 0 else '2027-01-01',
                     rooms=3, baths=2, approved_on='2008-01-01', parking=1, fee=23,
                     fee_basis='정액 관리비', direction='남향', direction_basis='거실')
        legal.update({'매매': dict(price=334000 - i * 100), '전세': dict(deposit=130000 + i),
                      '월세': dict(deposit=15000 + i, rent=280 + i)}[kind])
        if i == 28:
            legal.pop('rooms')  # incomplete legacy records must not be advertised
        closed = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat() if i == 29 else None
        listings.append(dict(id=listing_id(i), title=f'{name} 검증용 매물 {i}' +
                             (' 오래 걸리는 긴 제목을 줄바꿈으로 확인하는 테스트' * 4 if i == 3 else ''),
                             address=legal['location'], closed_at=closed,
                             images=['/img/bg-img/slide1.jpg'] * (10 if i == 0 else 1 if i % 2 else 0)))
        verifications.append(dict(listing_id=listing_id(i), tier='site_visit' if i % 2 == 0 else 'owner_listed',
                                  listing_scope='exclusive', transaction_type=kind, legal_display=legal, closed_at=closed,
                                  verified_at=(datetime.now(timezone.utc) - timedelta(days=40 if i == 27 else i)).isoformat()))
    return {'property_listings': listings, 'pf_public_listing_verifications_h1': verifications}


def synthetic_client(data):
    return 'const rows = ' + json.dumps(data, ensure_ascii=False) + ''';
    export function getClient() {return {from(name) {
      let records = [...(rows[name] || [])], single = false;
      return {select(){return this}, order(){return this},limit(n){records=records.slice(0,n);return this},
        gt(k,v){records=records.filter(x=>x[k]>v);return this},eq(k,v){records=records.filter(x=>x[k]===v);return this},
        in(k,v){records=records.filter(x=>v.includes(x[k]));return this},maybeSingle(){single=true;return this},
        then(resolve){resolve({data:single?records[0]??null:records,error:window.fixtureFailure?{code:'FIXTURE_FAILURE'}:null})}};
    }}};'''


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def run(args):
    from playwright.sync_api import expect, sync_playwright
    began = monotonic()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=PUBLIC))
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    root = origin + '/jamsilsari/'
    data = fixtures()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=str(args.chromium), args=['--no-sandbox', '--disable-dev-shm-usage'])
            for width in (360, 390, 1280):
                context = browser.new_context(viewport={'width': width, 'height': 844}, reduced_motion='reduce')
                mode = 'full'
                issues, writes = [], []

                def intercept(route):
                    request = route.request
                    parsed = urlparse(request.url)
                    if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
                        writes.append(request.method)
                        route.fulfill(status=204)
                    elif request.url.startswith(origin + '/'):
                        if parsed.path == '/jamsilsari/js/client.mjs':
                            route.fulfill(body=synthetic_client(data if mode == 'full' else {}), content_type='text/javascript')
                        else:
                            route.continue_()
                    elif args.site_fonts and parsed.netloc in {'fonts.googleapis.com', 'fonts.gstatic.com'}:
                        route.continue_()
                    elif request.resource_type == 'stylesheet':
                        route.fulfill(body='', content_type='text/css')
                    elif request.resource_type == 'script':
                        route.fulfill(body='', content_type='text/javascript')
                    elif request.resource_type in {'fetch', 'xhr'}:
                        route.fulfill(json=[], headers={'Access-Control-Allow-Origin': '*'})
                    else:
                        route.fulfill(status=204)

                context.route('**/*', intercept)
                page = context.new_page()
                page.set_default_timeout(4000)
                page.set_default_navigation_timeout(12000)
                page.on('pageerror', lambda error: issues.append(str(error)))
                page.on('console', lambda message: issues.append(message.text) if message.type == 'error' else None)

                def snap(name):
                    assert page.evaluate('document.documentElement.scrollWidth === innerWidth'), (width, name, 'horizontal overflow')
                    # Pin the sticky header to the document top, not the last clicked row.
                    page.evaluate('scrollTo(0,0)')
                    page.screenshot(path=out / f'{width}-{name}.png', animations='disabled', full_page=True)

                page.goto(root + 'index.html')
                expect(page.locator('#count')).to_have_text('28건')
                assert page.locator('#complex-search').bounding_box()['y'] < 844
                box = page.locator('.types').bounding_box()
                assert box['y'] + box['height'] <= 844
                assert page.locator('.types').evaluate('(node) => node.scrollWidth <= node.clientWidth')
                assert len(set(page.locator('.site-head nav a:visible').evaluate_all('(nodes) => nodes.map(n => n.getBoundingClientRect().top)'))) == 1
                snap('home')
                search = page.get_by_role('combobox', name='단지로 집 찾기')
                search.fill('주공5');expect(page.get_by_role('listbox').get_by_role('option', name='잠실주공5단지', exact=False)).to_be_visible()
                search.press('Escape');expect(search).to_have_attribute('aria-expanded', 'false')
                search.fill('잠실 엘스');search.press('ArrowDown');snap('search');search.press('Enter')
                expect(page.get_by_role('heading', name='잠실엘스', exact=True)).to_be_visible()
                expect(page.locator('.complex-section .card')).to_have_count(7)
                expect(page.get_by_role('heading', name='전용 84㎡ 월별 매매 흐름')).to_be_visible()
                page.get_by_text('월별 거래 표 보기').click()
                snap('complex')
                page.get_by_role('tab',name='전세').click()
                expect(page.get_by_role('heading',name='전용 84㎡ 월별 전세 흐름 (신규 계약)')).to_be_visible()
                assert page.locator('.area-ledger').evaluate('(n) => n.scrollWidth <= n.clientWidth')
                assert page.locator('.area-ledger tbody tr').first.locator('td').last.locator('span').count() == 2
                assert page.locator('.area-ledger time').first.inner_text().count('.') == 2
                assert page.locator('.area-ledger th').first.evaluate('(n) => getComputedStyle(n).whiteSpace') == 'nowrap'
                page.get_by_text('월별 거래 표 보기').click();snap('jeonse')
                page.get_by_role('tab',name='매매').click()
                page.locator('.complex-section .card a').first.click()
                expect(page.get_by_text('10장 중 1번째')).to_be_visible()
                page.get_by_role('button', name='다음 사진').click();expect(page.get_by_text('10장 중 2번째')).to_be_visible()
                page.locator('.photo-open').click();expect(page.get_by_role('dialog')).to_be_visible();page.keyboard.press('Escape')
                expect(page.locator('.photo-open')).to_be_focused()
                page.locator('.detail-actions .fav').click();expect(page.locator('.detail-actions .fav')).to_have_attribute('aria-pressed', 'true')
                expect(page.locator('.legal-info').get_by_text('33억 4,000만원',exact=True)).to_be_visible()
                if width == 1280:
                    for label in ('전화 문의','중개보수 계산기','단지 시세 보기'):
                        assert page.locator('#detail').get_by_role('link',name=label,exact=True).evaluate('(n) => getComputedStyle(n).justifyContent') == 'center'
                snap('listing')
                page.goto(root + 'index.html?' + urlencode({'type':'매매','complex':'jamsil-els','area':'medium','sort':'price'}))
                expect(page.locator('#count')).to_have_text('7건')
                if width < 1000:
                    page.get_by_role('button',name='조건',exact=True).click()
                    snap('filters')
                    page.keyboard.press('Escape')
                first = page.locator('#results .card a').nth(2)
                first.scroll_into_view_if_needed()
                old_y = page.evaluate('scrollY')
                first.click();expect(page.locator('.legal-info')).to_be_visible()
                page.locator('.detail-actions .fav').click();page.get_by_role('link',name='매물 목록으로',exact=True).click()
                expect(page.locator('#count')).to_have_text('7건')
                assert 'sort=price' in page.url
                assert abs(page.evaluate('scrollY') - old_y) <= 70
                page.get_by_role('link',name='찜한 매물',exact=True).click()
                page.locator('#favorites [data-compare]').first.click();page.locator('#favorites [data-compare]').nth(1).click()
                expect(page.locator('.comparison table tbody tr')).to_have_count(7)
                expect(page.locator('.comparison').get_by_text('23만원',exact=True)).to_have_count(2)
                page.locator('.comparison').scroll_into_view_if_needed();snap('compare')
                page.goto(root + 'complex.html?id=jamsil-els');page.get_by_role('tab',name='월세').click()
                expect(page.locator('#complex-trend')).to_be_empty();snap('wolse')
                page.get_by_label('찾는 전용면적').select_option('84');page.get_by_label('보증금 상한 (만원)').fill('20000')
                page.get_by_role('link',name='조건 알려주기').click()
                expect(page.locator('textarea[name=message]')).to_have_value('잠실살이에서 찾는 조건\n단지: 잠실엘스\n거래 유형: 월세\n전용면적: 84㎡\n보증금: 최대 20,000만원')
                expect(page.get_by_role('heading',name='잠실살이에서 고른 조건을 적어 두었습니다')).to_be_in_viewport()
                expect(page.locator('[data-inquiry-mvp-form]')).to_be_in_viewport()
                expect(page.locator('input[name=phone]')).to_have_value('');expect(page.locator('input[name=name]')).to_have_value('')
                snap('contact')
                if width == 390:
                    page.goto(root + 'listing.html?id=' + listing_id(2));expect(page.get_by_text('등록된 사진이 없습니다.')).to_be_visible()
                    page.goto(root + 'listing.html?id=' + listing_id(1));expect(page.get_by_text('1장 중 1번째')).to_be_visible()
                    page.goto(root + 'listing.html?id=' + listing_id(29));expect(page.get_by_text('공개가 끝났거나 현재 게시되지 않은 매물입니다.')).to_be_visible()
                    page.goto(root + 'complex.html?' + urlencode({'id':'<script>not markup</script>'}));expect(page.get_by_text('찾는 단지가 없습니다.')).to_be_visible()
                    page.goto(root + 'index.html?' + urlencode({'type':'매매','minPrice':'10','maxPrice':'1','complex':'<script>not markup</script>','maxRent':'abc'}))
                    expect(page.locator('#count')).to_have_text('10건');expect(page.locator('#applied-filters button')).to_have_count(1)
                    page.get_by_role('button',name='조건',exact=True).click()
                    minimum = page.locator('[name=minPrice]'); maximum = page.locator('[name=maxPrice]')
                    minimum.fill('abc');page.get_by_role('button',name='조건 적용').click()
                    assert minimum.evaluate('(n) => n.validity.patternMismatch')
                    minimum.fill('20');maximum.fill('10');page.get_by_role('button',name='조건 적용').click()
                    expect(page.get_by_text('최소 금액이 최대 금액보다 큽니다.')).to_be_visible()
                    minimum.fill('0');page.get_by_role('button',name='조건 적용').click()
                    expect(page.get_by_text('조건에 맞는 매물이 없습니다')).to_be_visible()
                    page.goto(root + 'index.html');expect(page.locator('#count')).to_have_text('28건')
                    page.get_by_role('button',name='조건',exact=True).click()
                    expect(page.locator('[name=minPrice]')).to_be_disabled()
                    expect(page.locator('#minPrice-help')).to_have_text('거래 유형을 먼저 고르세요')
                    page.locator('#sheet-type').select_option('매매');page.locator('[name=minPrice]').fill('334000')
                    expect(page.locator('#minPrice-help')).to_have_text('33억 4,000만원')
                    page.get_by_role('button',name='조건 적용').click();expect(page.locator('#count')).to_have_text('1건')
                    mode = 'empty';page.goto(root + 'index.html');expect(page.get_by_text('매물장을 채우는 중입니다')).to_be_visible()
                    page.get_by_role('link',name='조건 알려주기').scroll_into_view_if_needed();snap('empty')
                page.add_init_script('window.fixtureFailure = true;')
                page.goto(root + 'index.html');expect(page.get_by_text('매물을 불러오지 못했습니다.')).to_be_visible()
                expect(page.locator('#filters')).to_be_hidden()
                expect(page.get_by_role('button',name='다시 불러오기')).to_be_visible()
                expect(page.get_by_role('link',name='단지 시세 보기')).to_have_attribute('href','#towns');snap('failure')
                assert not writes, (width, 'Unexpected browser writes', writes)
                assert not issues, (width, issues)
                print(f'{width}px: verified browser flow, 0 horizontal overflow, 0 console errors', flush=True)
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print(f'Capture folder: {out}; {monotonic()-began:.1f} seconds')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--chromium', required=True, type=Path)
    cli.add_argument('--output', required=True, type=Path)
    cli.add_argument('--site-fonts', action='store_true', help='Allow the existing Google Font requests for visual review')
    run(cli.parse_args())
