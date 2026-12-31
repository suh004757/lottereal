"""Exercise the remaining G flows against the approved synthetic Supabase.

Real boundaries: admin own-listing publication, public read, Auth signup,
favorite sync, tenancy invite/dashboard/end. The registration form uses an
explicit browser-only adapter because the reviewed M1 candidate keeps anonymous
request INSERT revoked; no registration row is written.
"""
import argparse
import json
import mimetypes
import os
import shlex
from datetime import datetime
from pathlib import Path
from secrets import token_hex, token_urlsafe
from tempfile import TemporaryDirectory
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from zoneinfo import ZoneInfo


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--env-file', type=Path, required=True)
parser.add_argument('--host', choices=('host.docker.internal', '127.0.0.1', 'localhost'), required=True)
parser.add_argument('--fixture-admin-field', required=True, help='Name (not value) of the local fixture administration credential field')
parser.add_argument('--chromium', type=Path, required=True)
parser.add_argument('--out', type=Path, required=True)
args = parser.parse_args()
if not __debug__ or not args.chromium.is_file():
    parser.error('require assertions and a local Chromium executable')
args.out.mkdir(parents=True, exist_ok=True)

values: dict[str, str] = {}
for line in args.env_file.read_text().splitlines():
    key_name, separator, raw = line.partition('=')
    if separator and key_name.startswith('JSL_'):
        parts = shlex.split(raw, comments=True)
        if len(parts) == 1:
            values[key_name] = parts[0]
configured = urlsplit(values['JSL_SUPABASE_URL'])
if (configured.scheme not in {'http', 'https'} or configured.hostname not in {'host.docker.internal', 'localhost', '127.0.0.1'}
        or configured.port != 44321 or configured.username or configured.password or configured.path not in {'', '/'}
        or configured.query or configured.fragment):
    raise SystemExit('Unexpected local API configuration; no request sent')
base = f'{configured.scheme}://{args.host}:44321'
client = build_opener(ProxyHandler({}), NoRedirect())
anon_key = values['JSL_ANON_KEY']
fixture_key = values[args.fixture_admin_field]


def request(method: str, path: str, data: Any = None, token: str | None = None,
            api_key: str = anon_key, extra_headers: dict[str, str] | None = None) -> tuple[int, bytes, dict[str, str]]:
    headers = {'apikey': api_key, 'Accept': 'application/json'}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if extra_headers:
        headers.update(extra_headers)
    encoded = None if data is None else (data if isinstance(data, bytes) else json.dumps(data).encode())
    try:
        with client.open(Request(base + path, encoded, headers, method=method), timeout=10) as response:
            return response.status, response.read(), {key.lower(): value for key, value in response.headers.items()}
    except HTTPError as exc:
        return exc.code, exc.read(), {key.lower(): value for key, value in exc.headers.items()}
    except (URLError, TimeoutError):
        return 0, b'', {}


def decoded(response: tuple[int, bytes, dict[str, str]]) -> tuple[int, Any]:
    status, raw, _ = response
    try:
        body = json.loads(raw) if raw else None
    except ValueError:
        body = None
    return status, body


def checked(label: str, response: tuple[int, bytes, dict[str, str]], statuses=(200,)) -> Any:
    status, body = decoded(response)
    ok = status in statuses
    print(f'{label}: HTTP {status} ({"pass" if ok else "fail"})', flush=True)
    if not ok:
        code = body.get('code') if isinstance(body, dict) else None
        raise RuntimeError(f'{label} failed: HTTP {status}' + (f' code {code}' if code else ''))
    return body


def post(path: str, data: Any, token: str | None = None, api_key: str = anon_key,
         prefer: str | None = None) -> tuple[int, bytes, dict[str, str]]:
    return request('POST', path, data, token, api_key, {'Prefer': prefer} if prefer else None)


def rpc(name: str, payload: Any, token: str):
    return post('/rest/v1/rpc/' + name, payload, token)


def login(email: str, password: str, label: str) -> dict[str, Any]:
    result = checked(label, post('/auth/v1/token?grant_type=password', {'email': email, 'password': password}))
    if not isinstance(result, dict) or not result.get('access_token') or not result.get('user', {}).get('id'):
        raise RuntimeError(label + ' returned no session')
    return result


admin_session = login(values['JSL_ADMIN_EMAIL'], values['JSL_ADMIN_PASSWORD'], 'Admin synthetic login')
admin = admin_session['access_token']
run = token_hex(5)
customer_email = f'g-remaining-{run}@example.com'
customer_password = token_urlsafe(32)
customer_identity = checked('Create isolated customer identity', post(
    '/auth/v1/admin/users', {'email': customer_email, 'password': customer_password, 'email_confirm': True},
    fixture_key, fixture_key), (200, 201))
customer_session = login(customer_email, customer_password, 'Customer synthetic login')
customer_id = customer_identity['id']

title = f'G 합성 자체 매물 {run}'
property_payload = {
    'title': title, 'description': 'G 전체 흐름 확인용 합성 매물', 'price': 90, 'deposit': 0,
    'monthly_rent': 90, 'currency': 'KRW', 'address': '서울 송파구 잠실동 40', 'city': 'Seoul',
    'district': '잠실동', 'property_type': '월세', 'images': [], 'contact_name': '합성 담당',
    'contact_email': customer_email, 'user_id': admin_session['user']['id']
}
listing_rows = checked('Create exact synthetic own listing', post(
    '/rest/v1/property_listings?select=id,title', property_payload, admin, anon_key, 'return=representation'), (200, 201))
if not isinstance(listing_rows, list) or len(listing_rows) != 1:
    raise RuntimeError('Synthetic listing insert did not return one row')
listing_id = listing_rows[0]['id']
tenancy_id: str | None = None
published = False

public = Path.cwd() / 'public'
origin = 'https://g-remaining-fixture.test'
today = datetime.now(ZoneInfo('Asia/Seoul')).date().isoformat()
fixture_request_path = '/rest/v1/pf_listing_requests'
fixture_request_payloads: list[dict[str, Any]] = []


def session_storage_script(session: dict[str, Any]) -> str:
    safe = {key: session[key] for key in ('access_token', 'refresh_token', 'expires_at', 'token_type', 'user') if key in session}
    return 'localStorage.setItem("jamsilsari-member-session",' + json.dumps(json.dumps(safe)) + ');'


def proxy(route) -> None:
    req = route.request
    parsed = urlsplit(req.url)
    path = parsed.path + (('?' + parsed.query) if parsed.query else '')
    headers = req.all_headers()
    forwarded = {key: value for key, value in headers.items() if key.lower() in {
        'apikey', 'authorization', 'content-type', 'prefer', 'range', 'accept-profile', 'content-profile'
    }}
    token = None
    api_key = forwarded.pop('apikey', anon_key)
    authorization = forwarded.pop('authorization', '')
    if authorization.startswith('Bearer '):
        token = authorization.removeprefix('Bearer ')
    status, body, response_headers = request(req.method, path, req.post_data_buffer, token, api_key, forwarded)
    fulfill_headers = {}
    for name in ('content-type', 'content-range', 'range-unit', 'location'):
        if name in response_headers:
            fulfill_headers[name] = response_headers[name]
    route.fulfill(status=status or 502, body=body, headers=fulfill_headers)


def intercept(route) -> None:
    req = route.request
    parsed = urlsplit(req.url)
    if parsed.netloc in {'fonts.googleapis.com', 'fonts.gstatic.com'}:
        # Keep Korean glyphs legible in the evidence; no fixture data is sent
        # because these are the page's static font requests only.
        route.continue_()
        return
    if not req.url.startswith(origin + '/'):
        route.abort()
        return
    if parsed.path == '/rest/v1/rpc/pf_h1_fields_ready':
        # The approved fixture has M1 but not the optional H1 expansion. Return
        # the same false readiness value the UI derives from a missing RPC,
        # without turning that expected state into a browser console error.
        route.fulfill(status=200, content_type='application/json', body='false')
        return
    if req.method == 'POST' and parsed.path == fixture_request_path:
        # M1 intentionally revokes request INSERT from every API role until the
        # owner gate. Exercise the real form/payload without weakening that gate.
        payload = json.loads(req.post_data or '{}')
        assert payload.get('privacy_consent') is True and payload.get('brokerage_consent') is True
        fixture_request_payloads.append(payload)
        route.fulfill(status=201, content_type='application/json', body='')
        return
    if parsed.path.startswith('/auth/v1/') or parsed.path.startswith('/rest/v1/'):
        proxy(route)
        return
    if parsed.path == '/favicon.ico':
        route.fulfill(status=204, body='')
        return
    if parsed.path == '/qa-admin-platform.html':
        route.fulfill(content_type='text/html', body='''<!doctype html><meta charset="utf-8"><title>합성 관리자</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;600;700&display=swap">
<style>body{font-family:'Noto Sans KR',sans-serif}</style>
<link rel="stylesheet" href="/css/admin-dashboard.css"><script src="/js/vendor/supabase-2.45.4.min.js"></script>
<div id="pf-request-count"></div><div id="pf-requests-body"></div><div id="pf-listings-body"></div>
<div id="pf-contracts-body"></div><div id="pf-metrics-body"></div>''')
        return
    path = (public / parsed.path.lstrip('/')).resolve()
    if not path.is_relative_to(public) or not path.is_file():
        route.fulfill(status=404)
        return
    if path.name == 'appConfig.js':
        route.fulfill(content_type='application/javascript', body='export const APP_CONFIG=' + json.dumps({
            'BACKEND_PROVIDER': 'supabase', 'SUPABASE_URL': origin, 'SUPABASE_KEY': anon_key
        }))
        return
    if path.name == 'config.mjs' and path.parent.name == 'js' and path.parent.parent.name == 'jamsilsari':
        text = path.read_text().replace('ENABLE_SIGN_IN = false', 'ENABLE_SIGN_IN = true')
        text = text.replace('ENABLE_CONTRACTS = false', 'ENABLE_CONTRACTS = true')
        text = text.replace('ENABLE_REQUESTS = false', 'ENABLE_REQUESTS = true')
        route.fulfill(content_type='application/javascript', body=text)
        return
    mime = 'application/javascript' if path.suffix in ('.mjs', '.js') else mimetypes.guess_type(path)[0]
    route.fulfill(path=str(path), content_type=mime)


def instrument(page):
    errors: list[str] = []
    def console_error(message):
        if message.type == 'error':
            location = message.location.get('url', '') if message.location else ''
            errors.append('console: ' + message.text + (f' [{location}]' if location else ''))
    page.on('console', console_error)
    page.on('pageerror', lambda error: errors.append('page: ' + str(error)))
    return errors


def observe(page, name: str, errors: list[str]) -> None:
    for width in (390, 1280):
        page.set_viewport_size({'width': width, 'height': 900})
        page.locator('body').wait_for()
        overflow = page.evaluate('Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth')
        assert overflow <= 1, f'{name} has {overflow}px horizontal overflow at {width}px'
        assert not errors, f'{name} browser errors: {errors}'
        page.screenshot(path=str(args.out / f'{name}-{width}.png'), full_page=True)
    page.set_viewport_size({'width': 390, 'height': 820})
    print(f'{name}: 390/1280 overflow 0, console errors 0')


from playwright.sync_api import sync_playwright

try:
    with TemporaryDirectory() as home, sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=str(args.chromium), args=[
            '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-crash-reporter'
        ], env={**os.environ, 'HOME': home})

        admin_page = browser.new_page(viewport={'width': 390, 'height': 820})
        admin_errors = instrument(admin_page)
        admin_page.route('**/*', intercept)
        admin_page.goto(origin + '/qa-admin-platform.html')
        admin_page.wait_for_function("typeof globalThis.supabase?.createClient === 'function'")
        admin_page.evaluate("""async ({token,key}) => {
          const {createAdminPlatformApi,mountAdminPlatform}=await import('/js/adminPlatform.js');
          const client=globalThis.supabase.createClient(location.origin,key,{
            global:{headers:{Authorization:`Bearer ${token}`}},
            auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
          });
          window.gAdmin=mountAdminPlatform({api:createAdminPlatformApi(client,async()=>{}),openRequest:()=>{}});
          await window.gAdmin.activate('pf-listings');
        }""", {'token': admin, 'key': anon_key})
        listing_group = admin_page.get_by_role('group', name=title, exact=True)
        listing_group.wait_for(timeout=10000)
        listing_group.locator('summary').filter(has_text='게시 확인 입력').click()
        listing_group.locator('textarea[name=paste_text]').fill(
            '월세 0/90\n서울 송파구 잠실동 40, 합성 101동\n전용 39㎡ 아파트\n3/8층\n방 2 욕실 1\n남향 거실 기준\n사용승인일 2011-01-01\n주차 1대\n즉시 입주\n관리비 없음')
        listing_group.get_by_role('button', name='글에서 채우기').click()
        listing_group.get_by_text('칸을 채웠습니다.', exact=False).wait_for()
        form = listing_group.locator('form')
        expected = {'location': '잠실동', 'area': '39', 'floor': '3', 'total_floors': '8', 'rooms': '2', 'baths': '1', 'deposit': '0', 'rent': '90'}
        for name, value in expected.items():
            assert value in form.locator(f'[name={name}]').input_value(), (name, form.locator(f'[name={name}]').input_value())
        for name, value in {'authority': '소유자', 'requested_on': today, 'advertising_terms': '월세 광고 의뢰 확인'}.items():
            form.locator(f'[name={name}]').fill(value)
        form.locator('[name=intake_channel]').select_option('전화')
        form.locator('[name=office_verified]').check()
        form.get_by_role('button', name='플랫폼 게시').click()
        admin_page.get_by_text('플랫폼 게시 기록을 저장했습니다.', exact=True).wait_for(timeout=10000)
        published = True
        observe(admin_page, '11-admin-own-paste-posted', admin_errors)

        guest = browser.new_page(viewport={'width': 390, 'height': 820})
        guest_errors = instrument(guest)
        guest.route('**/*', intercept)
        guest.goto(origin + '/jamsilsari/listing.html?' + urlencode({'id': listing_id}))
        guest.get_by_role('heading', name=title).wait_for(timeout=10000)
        inquiry = guest.get_by_role('link', name='전화 문의', exact=True)
        assert inquiry.get_attribute('href', timeout=5000).startswith('tel:')
        observe(guest, '12-public-own-detail', guest_errors)

        customer = browser.new_page(viewport={'width': 390, 'height': 820})
        customer_errors = instrument(customer)
        customer.add_init_script('localStorage.setItem("jamsilsari:favorites",' + json.dumps(json.dumps([listing_id])) + ');')
        customer.add_init_script(session_storage_script(customer_session))
        customer.route('**/*', intercept)
        customer.goto(origin + '/jamsilsari/login.html?return=%2Fjamsilsari%2Fme.html')
        customer.get_by_text('가입을 마치려면 동의가 필요합니다', exact=True).wait_for(timeout=10000)
        for box in customer.locator('#login-controls input[type=checkbox]').all():
            box.check()
        customer.get_by_role('button', name='가입 완료').click()
        customer.wait_for_url('**/jamsilsari/me.html', timeout=10000)
        customer.get_by_role('heading', name=title).wait_for(timeout=10000)
        assert customer.get_by_role('button', name=title + ' 찜 해제').get_attribute('aria-pressed') == 'true'
        favorite_rows = checked('Read back account favorite', request(
            'GET', f'/rest/v1/pf_favorites?select=user_id,listing_id&user_id=eq.{customer_id}&listing_id=eq.{listing_id}',
            token=customer_session['access_token']))
        assert favorite_rows == [{'user_id': customer_id, 'listing_id': listing_id}]
        observe(customer, '13-signup-favorite-synced', customer_errors)

        request_page = browser.new_page(viewport={'width': 390, 'height': 820})
        request_errors = instrument(request_page)
        request_page.route('**/*', intercept)
        request_page.goto(origin + '/jamsilsari/request.html')
        request_page.locator('[name=transaction_type]').select_option('월세')
        request_page.locator('[name=property_type]').select_option(label='아파트')
        request_page.locator('.request-extras > summary').click()
        fields = {
            'district': '잠실동', 'address_text': '서울 송파구 잠실동 합성 주소', 'deposit_manwon': '0',
            'monthly_rent_manwon': '91', 'area_m2': '39', 'description': '합성 등록 요청',
            'owner_name': '합성 의뢰인', 'owner_phone': f'02-0000-{int(run, 16) % 10000:04d}'
        }
        for name, value in fields.items():
            request_page.locator(f'[name={name}]').fill(value)
        request_page.locator('[name=owner_role]').select_option('소유자')
        request_page.locator('[name=privacy_consent]').check()
        request_page.locator('[name=brokerage_consent]').check()
        request_page.get_by_role('button', name='등록 요청 보내기').click()
        request_page.get_by_role('heading', name='등록 요청을 받았습니다').wait_for(timeout=10000)
        assert fixture_request_payloads
        expected_phone = fields['owner_phone'].replace('-', '')
        assert all(payload['owner_phone'].replace('-', '') == expected_phone for payload in fixture_request_payloads)
        assert len(fixture_request_payloads) == 1, 'registration form submitted more than once'
        observe(request_page, '14-registration-request-browser-mock', request_errors)

        admin_page.evaluate("window.gAdmin.activate('pf-contracts')")
        admin_page.locator('#pf-contracts-body summary').filter(has_text='계약 등록').click(timeout=10000)
        contract_form = admin_page.locator('#pf-contracts-body form').filter(has_text='계약 생성 및 초대 발급')
        contract_form.wait_for(timeout=10000)
        contract_form.locator('[name=transaction_type]').select_option('월세')
        contract_fields = {
            'address_label': '잠실동 합성 계약', 'contract_date': today, 'start_date': today,
            'end_date': f'{int(today[:4]) + 1}{today[4:]}', 'deposit_manwon': '0', 'monthly_rent_manwon': '90'
        }
        for name, value in contract_fields.items():
            contract_form.locator(f'[name={name}]').fill(value)
        contract_form.get_by_role('button', name='계약 생성 및 초대 발급').click()
        admin_page.get_by_text('계약을 생성했습니다.', exact=True).wait_for(timeout=10000)
        landlord_link = admin_page.get_by_label('임대인 초대 링크').input_value()
        fragment = urlsplit(landlord_link).fragment
        assert len(fragment) == 48
        admin_page.get_by_role('button', name='초대 링크 숨기기').click()
        assert not admin_page.get_by_label('임대인 초대 링크').count()

        invite = browser.new_page(viewport={'width': 390, 'height': 820})
        invite_errors = instrument(invite)
        invite.add_init_script(session_storage_script(customer_session))
        invite.route('**/*', intercept)
        invite.goto(origin + '/jamsilsari/invite.html#' + fragment)
        invite.get_by_role('button', name='이 계정으로 초대 수락').click(timeout=10000)
        invite.get_by_text('계약이 이 계정에 연결되었습니다.', exact=True).wait_for(timeout=10000)
        invite.get_by_role('link', name='내 계약으로 이동').click()
        invite.get_by_text('잠실동 합성 계약', exact=True).wait_for(timeout=10000)
        tenancy_rows = checked('Read back customer tenancy', request(
            'GET', '/rest/v1/pf_tenancies?select=id,status,address_label&address_label=eq.' + quote('잠실동 합성 계약'),
            token=customer_session['access_token']))
        assert isinstance(tenancy_rows, list) and len(tenancy_rows) == 1
        tenancy_id = tenancy_rows[0]['id']
        checked('End exact synthetic tenancy', rpc('admin_end_tenancy', {'tenancy_id': tenancy_id}, admin), (200, 204))
        invite.reload()
        invite.get_by_text('종료', exact=False).first.wait_for(timeout=10000)
        invite.get_by_role('heading', name='매물 재등록 요청').wait_for(timeout=10000)
        observe(invite, '15-contract-ended-dashboard', invite_errors)

        for page in (admin_page, guest, customer, request_page, invite):
            page.close()
        browser.close()
    print('Remaining G synthetic flows passed; registration request used the documented fixture-only gate adapter')
finally:
    if published:
        checked('Unlist exact synthetic own listing', rpc('admin_unlist_from_platform', {
            'listing_id': listing_id, 'reason': '합성 흐름 종료'
        }, admin), (200, 204))
