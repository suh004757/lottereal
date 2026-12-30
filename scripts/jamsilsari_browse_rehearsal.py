#!/usr/bin/env python3
"""Click the actual public pages in local Chromium. All backend data is synthetic."""
import argparse
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from functools import partial
from pathlib import Path
import re
from threading import Thread
from time import monotonic
from urllib.parse import unquote, urlencode, urlparse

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


def synthetic_client(data, cases=()):
    data = {**data, 'past_ads': cases}
    return 'const rows = ' + json.dumps(data, ensure_ascii=False) + ''';
    export function getClient() {return {auth:{getSession:async()=>({data:{session:null},error:null})},async rpc(name) {return {data:name === 'pf_seek_enabled' ? true : name === 'pf_public_past_ads' ? rows.past_ads : [],error:name === 'pf_public_past_ads' && window.pastAdsFailure ? {code:'FIXTURE_FAILURE'} : null}},from(name) {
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
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=args.public))
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    root = origin + '/jamsilsari/'
    data = fixtures()
    small = {key: rows[:3] for key, rows in data.items()}
    member = dict(id=listing_id(100), title='회원 사무소 검증용 매물', office_name='잠실 검증 공인중개사사무소',
                  office_address='서울 송파구 잠실동 100', registration_no='11710-2026-00001', representative='검증용',
                  registered_phone='02-1234-5678', transaction_type='매매', last_confirmed_at=datetime.now(timezone.utc).isoformat(),
                  legal_display=dict(data['pf_public_listing_verifications_h1'][0]['legal_display'],
                                     location='서울 송파구 잠실동 100 잠실엘스 101동', parking_basis='세대당', fee_items={'공용': 23}))
    thirty = {key: list(rows) for key, rows in data.items()}
    for i in (30, 31):
        thirty['property_listings'].append(dict(data['property_listings'][0], id=listing_id(i)))
        thirty['pf_public_listing_verifications_h1'].append(dict(data['pf_public_listing_verifications_h1'][0], listing_id=listing_id(i)))
    scenarios = dict(full=data, small=small, thirty=thirty, empty={}, member={'pf_public_member_listings':[member]})
    case = dict(dong='삼전동', deal_type='전세', advertised_month='2026-12-01')
    cases = [dict(case, deal_type='월세', advertised_month='2026-10-01'), case, case,
             *[dict(case, dong=dong) for dong in ('석촌동','잠실동','신천동','방이동','가락동','오금동')]]
    catalog = json.loads((args.public / 'jamsilsari/data/complexes.json').read_text())
    catalog['complexes'][-1]['name'] = '아주 긴 아파트 단지 이름의 표시를 확인하는 잠실 복합주거단지'
    public = args.public.resolve()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=str(args.chromium), ignore_default_args=['--disable-dev-shm-usage'], args=['--disable-gpu'])
            for width in args.widths:
                context = browser.new_context(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
                mode = 'full'
                issues, writes = [], []

                def intercept(route):
                    request = route.request
                    parsed = urlparse(request.url)
                    if request.method == 'POST' and parsed.path == '/rest/v1/rpc/pf_visit_enabled':
                        route.fulfill(json=False, headers={'Access-Control-Allow-Origin': '*'})  # Read-only feature switch.
                    elif request.method == 'POST' and parsed.path == '/rest/v1/rpc/pf_listing_sun_read':
                        route.fulfill(json=None, headers={'Access-Control-Allow-Origin': '*'})  # Read-only.
                    elif (request.method == 'POST' and parsed.path == '/rest/v1/rpc/pf_count_event'
                          and set(request.post_data_json) == {'p_event', 'p_listing', 'p_source'}):
                        route.fulfill(status=204, headers={'Access-Control-Allow-Origin': '*'})  # Fixed-value visit count.
                    elif request.method not in {'GET', 'HEAD', 'OPTIONS'}:
                        writes.append(request.method)
                        route.fulfill(status=204)
                    elif request.url.startswith(origin + '/'):
                        if parsed.path == '/jamsilsari/js/client.mjs':
                            route.fulfill(body=synthetic_client(scenarios[mode], cases if mode == 'full' and not args.baseline else ()), content_type='text/javascript')
                        elif parsed.path == '/jamsilsari/data/complexes.json':
                            route.fulfill(json=catalog)
                        else:
                            asset = (public / unquote(parsed.path).lstrip('/')).resolve()
                            if asset.is_relative_to(public) and asset.is_file():
                                route.fulfill(path=asset, content_type='text/javascript' if asset.suffix == '.mjs' else None)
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

                def snap(name, section=None):
                    if urlparse(page.url).path.startswith('/jamsilsari/'):
                        assert page.evaluate('document.documentElement.scrollWidth === innerWidth'), (width, name, 'horizontal overflow')
                    # Pin the sticky header to the document top, not the last clicked row.
                    page.evaluate('scrollTo(0,0)')
                    if section:
                        page.locator(section).evaluate("n => {scrollBy(0,n.getBoundingClientRect().top - 125)}")
                    page.screenshot(path=out / f'{width}-{name}.png', animations='disabled')

                def aligned(selector):
                    boxes = page.locator(selector).evaluate_all('(nodes) => nodes.map(n => n.getBoundingClientRect().toJSON())')
                    assert len(boxes) > 1, (width, selector, boxes)
                    for edge in ('top', 'bottom'):
                        coords = [r[edge] for r in boxes]
                        assert max(coords) - min(coords) <= 1, (width, selector, edge, coords)
                    assert all(min(b['width'], b['height']) >= 44 for b in boxes), (width, selector, boxes)

                page.goto(root + 'me.html')
                if not args.baseline:
                    expect(page.locator('#main').get_by_role('link',name='매물 보러 가기')).to_be_visible()
                    expect(page.locator('#main').get_by_role('link',name='단지 시세 보기')).to_be_visible()
                    expect(page.locator('#favorites')).to_be_hidden()
                else:
                    expect(page.locator('#favorites')).to_contain_text('찜한 매물이 없습니다.')
                snap('saved-empty')
                page.goto(root + 'request.html');expect(page.locator('#request-form')).to_be_visible()
                page.locator('[name=transaction_type]').select_option('월세');snap('request')
                if not args.baseline and width >= 1104:
                    aligned('#request-form :is([name=transaction_type],[name=property_type])')
                    aligned('#request-form :is([name=deposit_manwon],[name=monthly_rent_manwon])')
                    guide = page.locator('.request-guide')
                    page.evaluate('scrollBy(0, 550)');expect(guide).to_be_in_viewport()
                page.goto(root + 'login.html');expect(page.locator('#login-controls')).to_be_visible();snap('login')
                if not args.baseline:
                    box = page.locator('#login-controls').bounding_box()
                    assert abs(box['x'] + box['width']/2 - width/2) <= 1
                mode = 'member'
                page.goto(root + f'listing.html?id={listing_id(100)}&source=member')
                expect(page.get_by_role('heading',name='광고주와 문의')).to_be_visible();snap('member')
                mode = 'full'

                page.goto(root + 'index.html')
                expect(page.locator('#count')).to_have_text('28건')
                if not args.baseline:
                    section = page.get_by_role('region', name='과거 플랫폼에 올라왔던 매물 종류입니다')
                    cards = section.locator('#past-ad-list > li')
                    expect(cards).to_have_count(6)
                    expect(cards.first.get_by_role('heading')).to_have_text('삼전동 전세')
                    expect(cards.first.locator('time')).to_have_text('2026년 12월')
                    expect(cards.first.get_by_role('link')).to_have_attribute('href', re.compile(r'^seek\.html\?from=jamsilsari&type=%EC%A0%84%EC%84%B8&place='))
                    assert not re.search(r'\d건', section.inner_text())
                    section.get_by_role('button', name='더 보기').click()
                    assert cards.count() > 6
                    expect(cards.nth(6).get_by_role('link')).to_be_focused()
                    expect(section.get_by_role('button', name='더 보기')).to_have_count(0)
                    section.get_by_role('button', name='전세', exact=True).click()
                    expect(section.get_by_role('button', name='전세', exact=True)).to_have_attribute('aria-pressed', 'true')
                    assert all(name.endswith('전세') for name in cards.get_by_role('heading').all_inner_texts())
                    expect(section.get_by_role('link', name='비슷한 집 구하기')).to_have_attribute('href', 'seek.html')
                    expect(section.get_by_role('link', name='집 내놓기')).to_have_attribute('href', 'request.html')
                    aligned('.past-ad-actions a')
                    assert section.evaluate("e => ['results','completed'].every(id => document.getElementById(id).compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)")
                    assert '삼전동 전세' not in page.locator('script[type="application/ld+json"]').first.text_content()
                    assert not any(word in section.inner_text() for word in ('거래완료','중개','계약','실적'))
                    snap('past-ads', '#past-ads')
                    if args.past_ads_only:
                        mode = 'small'
                        page.reload()
                        expect(page.locator('#past-ads')).to_be_hidden()
                        mode = 'full'
                        page.add_init_script('window.pastAdsFailure = true;')
                        page.reload()
                        expect(page.locator('#count')).to_have_text('28건')
                        expect(page.locator('#past-ads')).to_be_hidden()
                        assert not issues and not writes, (width, issues, writes)
                        print(f'{width}px: past ads flow, empty and unavailable states verified', flush=True)
                        context.close()
                        continue
                assert page.locator('#complex-search').bounding_box()['y'] < 844
                box = page.locator('.types').bounding_box()
                assert box['y'] + box['height'] <= 844
                assert page.locator('.types').evaluate('(node) => node.scrollWidth <= node.clientWidth')
                assert len(set(page.locator('.site-head nav a:visible').evaluate_all('(nodes) => nodes.map(n => n.getBoundingClientRect().top)'))) == 1
                snap('home')
                search = page.get_by_role('combobox', name='단지 이름이나 매물번호로 찾기')
                search.fill('주공5');expect(page.get_by_role('listbox').get_by_role('option', name='잠실주공5단지', exact=False)).to_be_visible()
                search.press('Escape');expect(search).to_have_attribute('aria-expanded', 'false')
                search.fill('잠실 엘스');search.press('ArrowDown');snap('search');search.press('Enter')
                expect(page.get_by_role('heading', name='잠실엘스', exact=True)).to_be_visible()
                expect(page.locator('.complex-section .card')).to_have_count(7)
                expect(page.get_by_role('heading', name='전용 84㎡ 월별 매매 흐름')).to_be_visible()
                page.get_by_text('월별 거래 표 보기').click()
                snap('complex','#complex-trend')
                if not args.baseline:
                    points = page.locator('.trade-point')
                    assert points.count() > 1
                    for point in points.all():
                        month, amount = point.get_attribute('aria-label').split(' · ')
                        expect(page.locator('#complex-trend tbody tr').filter(has_text=month).locator('td').first).to_have_text(amount)
                    first = points.first; first.hover();expect(page.locator('.chart-readout')).to_have_text(first.get_attribute('aria-label'))
                    first.focus();page.keyboard.press('Tab');expect(points.nth(1)).to_be_focused()
                    expect(page.locator('.chart-readout')).to_have_text(points.nth(1).get_attribute('aria-label'))
                    assert page.locator('.trade-axis span').count() == 3
                    snap('complex','#complex-trend')
                page.get_by_role('tab',name='전세').click()
                expect(page.get_by_role('heading',name='전용 84㎡ 월별 전세 흐름 (신규 계약)')).to_be_visible()
                assert page.locator('.area-ledger').evaluate('(n) => n.scrollWidth <= n.clientWidth')
                assert page.locator('.area-ledger tbody tr').first.locator('td').last.locator('span').count() == 2
                assert page.locator('.area-ledger time').first.inner_text().count('.') == 2
                assert page.locator('.area-ledger th').first.evaluate('(n) => getComputedStyle(n).whiteSpace') == 'nowrap'
                page.get_by_text('월별 거래 표 보기').click();snap('jeonse','#complex-trend')
                page.get_by_role('tab',name='매매').click()
                page.locator('.complex-section .card a').first.click()
                counter = (lambda n: f'{n}/10') if width < 704 else (lambda n: f'10장 중 {n}번째')
                expect(page.get_by_text(counter(1),exact=True)).to_be_visible()
                page.get_by_role('button', name='다음 사진').click();expect(page.get_by_text(counter(2),exact=True)).to_be_visible()
                page.locator('.photo-open').click();expect(page.get_by_role('dialog')).to_be_visible();page.keyboard.press('Escape')
                expect(page.locator('.photo-open')).to_be_focused()
                fav = page.locator('main .fav:visible').first;fav.click();expect(fav).to_have_attribute('aria-pressed', 'true')
                expect(page.locator('.legal-info').get_by_text('33억 4,000만원',exact=True)).to_be_visible()
                if width == 1280:
                    for label in ('전화 문의','중개보수 계산기','단지 시세 보기'):
                        assert page.locator('#detail').get_by_role('link',name=label,exact=True).evaluate('(n) => getComputedStyle(n).justifyContent') == 'center'
                snap('listing')
                page.goto(root + 'listing.html?id=' + listing_id(2));expect(page.get_by_text('등록된 사진이 없습니다.')).to_be_visible();snap('listing-no-photo')
                page.goto(root + 'index.html?' + urlencode({'type':'매매','complex':'jamsil-els','area':'medium','sort':'price'}))
                expect(page.locator('#count')).to_have_text('7건')
                if width <= (1104 if args.baseline else 1103):
                    if not args.baseline and width >= 768:

                        assert page.locator('.types').bounding_box()['x'] < page.locator('#open-conditions').bounding_box()['x'] < page.locator('[name=sort]').bounding_box()['x']
                        assert abs(page.locator('.types span').first.bounding_box()['y'] - page.locator('[name=sort]').bounding_box()['y']) <= 2
                    snap('browse-fields','#filters')
                    page.get_by_role('button',name='필터',exact=True).click()
                    snap('filters')
                    page.keyboard.press('Escape')
                first = page.locator('#results .card a').nth(2)
                first.scroll_into_view_if_needed()
                old_y = page.evaluate('scrollY')
                first.click();expect(page.locator('.legal-info')).to_be_visible()
                page.locator('main .fav:visible').first.click();page.get_by_role('link',name='매물 목록으로',exact=True).click()
                expect(page.locator('#count')).to_have_text('7건')
                assert 'sort=price' in page.url
                assert abs(page.evaluate('scrollY') - old_y) <= 70
                page.get_by_role('link',name='찜한 매물',exact=True).click()
                page.locator('#favorites [data-compare]').first.click();page.locator('#favorites [data-compare]').nth(1).click()
                expect(page.locator('.comparison table tbody tr')).to_have_count(8)
                expect(page.locator('.comparison').get_by_text('23만원',exact=True)).to_have_count(2)
                snap('compare','.comparison')
                page.goto(root + 'complex.html?id=jamsil-els');page.get_by_role('tab',name='월세').click()
                expect(page.locator('#complex-trend')).to_be_empty();snap('wolse')
                snap('complex-inquiry','.inquiry-conditions')
                page.get_by_label('보증금 상한 (만원)').fill('20000');page.get_by_label('월세 상한 (만원)').fill('80')
                page.get_by_role('link',name='원하는 조건 남기기').click()
                expect(page.locator('#seek-form')).to_be_visible()
                expect(page.locator('#seek-form [name=transaction_type]:checked')).to_have_value('월세')
                expect(page.locator('#seek-places input[value="잠실엘스"]')).to_be_checked()
                expect(page.locator('#seek-form [name=budget_manwon]')).to_have_value('20000')
                expect(page.locator('#seek-form [name=monthly_rent_manwon]')).to_have_value('80')
                expect(page.locator('#seek-form [name=phone]')).to_have_value('');expect(page.locator('#seek-form [name=name]')).to_have_value('')
                snap('contact')
                if width == 390 and not args.baseline:
                    page.goto(root + 'listing.html?id=' + listing_id(2));expect(page.get_by_text('등록된 사진이 없습니다.')).to_be_visible()
                    page.goto(root + 'listing.html?id=' + listing_id(1));expect(page.locator('.photo-open')).to_be_visible();expect(page.locator('.gallery-count')).to_be_hidden()
                    page.goto(root + 'listing.html?id=' + listing_id(29));expect(page.get_by_text('거래가 끝났거나 내려간 매물입니다')).to_be_visible()
                    page.goto(root + 'complex.html?' + urlencode({'id':'<script>not markup</script>'}));expect(page.get_by_text('찾는 단지가 없습니다.')).to_be_visible()
                    page.goto(root + 'index.html?' + urlencode({'type':'매매','minPrice':'10','maxPrice':'1','complex':'<script>not markup</script>','maxRent':'abc'}))
                    expect(page.locator('#count')).to_have_text('10건');expect(page.locator('#applied-filters button')).to_have_count(1)
                    page.get_by_role('button',name='필터',exact=True).click()
                    minimum = page.locator('[name=minPrice]'); maximum = page.locator('[name=maxPrice]')
                    minimum.fill('abc');page.get_by_role('button',name='조건 적용').click()
                    expect(page.locator('#filter-error')).to_contain_text('예: 35000 또는 3억 5천만원')
                    minimum.fill('20');maximum.fill('10');page.get_by_role('button',name='조건 적용').click()
                    expect(page.get_by_text('최소 금액이 최대 금액보다 커요. 다시 적어 주세요.')).to_be_visible()
                    minimum.fill('0');page.get_by_role('button',name='조건 적용').click()
                    expect(page.get_by_text('조건에 맞는 매물이 없습니다')).to_be_visible()
                    page.goto(root + 'index.html');expect(page.locator('#count')).to_have_text('28건')
                    page.get_by_role('button',name='필터',exact=True).click()
                    expect(page.locator('[name=minPrice]')).to_be_disabled()
                    expect(page.locator('#minPrice-help')).to_have_text('거래 유형을 먼저 골라 주세요')
                    page.locator('#sheet-type').select_option('매매');page.locator('[name=minPrice]').fill('334000')
                    expect(page.locator('#minPrice-help')).to_have_text('33억 4,000만원')
                    page.get_by_role('button',name='조건 적용').click();expect(page.locator('#count')).to_have_text('1건')
                for mode, count in [('thirty', 30), ('small', 3)]:
                    page.goto(root + 'index.html');expect(page.locator('#count')).to_have_text(f'{count}건')
                    snap(f'{count}-listings','#filters')
                if not args.baseline and width >= 1104:
                    fields = '#wide-fields .more-filters :is(select,input[type=text]):visible'
                    aligned(fields);expect(page.locator('#price-range')).to_be_hidden()
                    expect(page.locator('#clear-conditions')).to_be_hidden()
                    expect(page.get_by_role('button',name='조건 적용')).to_be_hidden()
                    page.get_by_role('radio',name='월세').check();expect(page.locator('#count')).to_have_text('1건')
                    aligned(fields);expect(page.locator('#sort-note')).to_be_hidden()
                    page.locator('[name=sort]').select_option('price');expect(page.locator('#sort-note')).to_be_visible()

                    minimum, maximum = (page.locator(f'[name={key}]') for key in ('minPrice','maxPrice'))
                    minimum.fill('20000');maximum.fill('10000');maximum.press('Enter')
                    expect(page.locator('#filter-error')).to_contain_text('최소 금액이 최대 금액보다 커요. 다시 적어 주세요.')
                    minimum.fill('10000');maximum.fill('20000');maximum.press('Enter');expect(page.locator('#count')).to_have_text('1건')
                    expect(page.get_by_role('button',name='보증금 1억원~2억원 지우기')).to_be_visible()
                    snap('rent-filters','#filters')
                    page.locator('[name=maxRent]').fill('100');page.keyboard.press('Tab');expect(page.locator('#count')).to_have_text('0건')
                    page.go_back();expect(page.locator('#count')).to_have_text('1건')
                    long_option = catalog['complexes'][-1]['slug']
                    page.locator('[name=complex]').select_option(long_option);expect(page.locator('#count')).to_have_text('0건')
                    aligned(fields);snap('long-complex','#filters')
                    page.locator('#clear-conditions').click();expect(page.locator('#count')).to_have_text('3건')
                page.goto(root + 'index.html?rooms=4%2B');expect(page.get_by_text('조건에 맞는 매물이 없습니다')).to_be_visible()
                expect(page.locator('#filters')).to_be_visible();snap('filtered-empty','#filters')
                mode = 'empty';page.goto(root + 'index.html');expect(page.get_by_text('아직 올라온 매물이 없습니다')).to_be_visible()
                if not args.baseline:
                    expect(page.locator('#past-ads')).to_be_hidden()
                    expect(page.locator('#filters')).to_be_hidden();expect(page.locator('#count')).to_be_hidden()
                    expect(page.locator('.stamp-note')).to_have_count(0)
                    if width == 1280:
                        assert page.locator('#towns .town-list').bounding_box()['y'] <= 880
                snap('empty')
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
    cli.add_argument('--public', default=PUBLIC, type=Path, help='Override the local static tree for before captures')
    cli.add_argument('--baseline', action='store_true', help='Capture the old layout without asserting the new design')
    cli.add_argument('--widths', nargs='+', type=int, default=[390,768,1024,1104,1280,1440,1920])
    cli.add_argument('--site-fonts', action='store_true', help='Allow the existing Google Font requests for visual review')
    cli.add_argument('--past-ads-only', action='store_true', help='Stop after the past ads checks and captures')
    run(cli.parse_args())
