"""Render real admin pages against an isolated, in-browser fixture; no backend traffic."""
import argparse
import mimetypes
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ORIGIN = 'https://admin-fixture.invalid'
SECTIONS = ('dashboard', 'properties', 'inquiries', 'reports', 'pf-requests', 'pf-listings', 'pf-contracts', 'pf-metrics', 'pf-intake', 'pf-offices', 'pf-member-queue')
PAGES = ('report-editor',)
RETIRED_PAGES = ('intake', 'family-listings')
SDK = '''
const user={id:'11111111-1111-4111-8111-111111111111',email:'fixture@example.invalid',app_metadata:{role:'admin'}};
const session={user};
const ok=data=>({data,error:null,count:0});
const auth={getUser:async()=>ok({user}),getSession:async()=>ok({session}),refreshSession:async()=>ok({session}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>ok(null)};
const seeded=new URL(location.href).searchParams.has('seeded');
const id='22222222-2222-4222-8222-222222222222', date='2026-12-19T00:00:00Z';
const tables={property_listings:[],inquiries:seeded?[{id,name:'합성 문의인',status:'unread',created_at:date,message:'합성 문의'}]:[],inquiry_comments:[],market_reports:seeded?[{id,title:'합성 리포트',slug:'synthetic-report',status:'draft',summary:'합성 요약',report_md:'합성 본문',updated_at:date,created_at:date}]:[]};
function query(table){
 let op, body, key, val, count=false, head=false, executed=false, result;
 const run=()=>{
  if(executed) return result;
  executed=true;
  const rows=tables[table] || [];
  let found=key?rows.filter(r=>r[key]===val):rows;
  if(op==='insert') { found=(Array.isArray(body)?body:[body]).map(r=>({id,created_at:date,...r})); rows.push(...found); }
  if(op==='update') found.forEach(r=>Object.assign(r,body));
  result={...ok(head?null:found),count:count?found.length:null};
  return result;
 };
 const proxy=new Proxy({}, {get:(_,name)=>{
  if(name==='select') return (_,opts)=>{count=Boolean(opts?.count);head=Boolean(opts?.head);return proxy;};
  if(name==='eq') return (k,v)=>{key=k;val=v;return proxy;};
  if(name==='insert'||name==='update') return data=>{op=name;body=data;return proxy;};
  if(name==='then') return resolve=>resolve(run());
  if(name==='single'||name==='maybeSingle') return async()=>ok(run().data?.[0] || null);
  return ()=>proxy;
 }});
 return proxy;
}
const storage={from:()=>({upload:async path=>ok({path}),getPublicUrl:path=>ok({publicUrl:`https://fixture.invalid/storage/${path}`})})};
globalThis.supabase={createClient:()=>({auth,storage,from:query,rpc:(name,args)=>{
 if(name==='admin_list_property_listings') return query('property_listings');
 if(name==='admin_set_listing_closed') { const row=tables.property_listings.find(r=>r.id===args.listing_id); if(row) row.closed_at=args.closed?date:null; }
 if(name==='admin_set_inquiry_status') tables.inquiries.find(r=>r.id===args.p_inquiry_id).status=args.p_status;
 return Promise.resolve(ok(name==='pf_admin_m1_ready'?false:[]));
}})};
'''
UNAUTH_SDK = '''
const ok=data=>({data,error:null,count:0});
const auth={getUser:async()=>ok({user:null}),getSession:async()=>ok({session:null}),refreshSession:async()=>ok({session:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>ok(null)};
globalThis.supabase={createClient:()=>({auth,from:()=>({then:resolve=>resolve(ok([]))}),rpc:async()=>ok([])})};
'''
PNG_1X1 = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cff0000004010100a7f5a2f50000000049454e44ae426082')


def exercise_listing(page):
    page.goto(f'{ORIGIN}/admin/dashboard.html?seeded#properties')
    page.locator('#addPropertyBtn').click()
    form = page.locator('#propertyForm')
    form.locator('[name=title]').fill('합성 신규 매물')
    form.locator('[name=transactionType]').select_option(label='매매')
    form.locator('[name=price]').fill('42000')
    form.locator('[name=address]').fill('서울 송파구 잠실동 1')
    page.locator('#propertyImages').set_input_files([
        {'name': f'fixture-{index}.png', 'mimeType': 'image/png', 'buffer': PNG_1X1}
        for index in range(10)
    ])
    page.locator('.admin-image-preview__item').nth(9).wait_for(timeout=8000)
    assert page.locator('.admin-image-preview__item').count() == 10
    form.get_by_role('button', name='매물 저장', exact=True).click()
    listings = page.locator('[data-admin-listings]')
    listings.get_by_text('합성 신규 매물', exact=True).wait_for(timeout=8000)
    listings.locator('[data-edit]').click()
    form.locator('[name=title]').fill('합성 수정 매물')
    form.get_by_role('button', name='매물 저장', exact=True).click()
    listings.get_by_text('합성 수정 매물', exact=True).wait_for(timeout=8000)
    listings.locator('.admin-listing-more summary').click()
    page.once('dialog', lambda dialog: dialog.accept())
    listings.locator('[data-close]').click()
    listings.get_by_text('거래 완료', exact=True).wait_for(timeout=8000)


def exercise_other_legacy_flows(page):
    page.evaluate("location.hash='inquiries'")
    inquiries = page.locator('[data-admin-inquiries]')
    inquiries.locator('button[data-status]').click(timeout=8000)
    inquiries.get_by_text('읽음', exact=True).wait_for(timeout=8000)
    inquiries.get_by_role('row').filter(has_text='합성 문의인').click()
    page.locator('#inquiryComment').fill('합성 코멘트')
    page.get_by_role('button', name='메모 남기기').click()
    page.locator('[data-inquiry-comments]').get_by_text('합성 코멘트', exact=True).wait_for(timeout=8000)
    page.keyboard.press('Escape')
    page.evaluate("location.hash='reports'")
    reports = page.locator('[data-admin-reports]')
    reports.locator('[data-edit-report]').click(timeout=8000)
    title = page.locator('#dashboard-report-title')
    from playwright.sync_api import expect
    expect(title).to_have_value('합성 리포트')
    title.fill('합성 수정 리포트')
    page.locator('#dashboard-save-report-btn').click()
    reports.get_by_text('합성 수정 리포트', exact=True).wait_for(timeout=8000)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    from playwright.sync_api import sync_playwright

    root = Path(__file__).resolve().parents[1] / 'public'
    args.out.mkdir(parents=True, exist_ok=True)

    def serve_with_sdk(route, sdk):
        url = urlsplit(route.request.url)
        if url.scheme == 'https' and ((url.netloc == 'fonts.googleapis.com' and url.path == '/css2') or (url.netloc == 'fonts.gstatic.com' and url.path.startswith('/s/'))):
            route.continue_()
            return
        if (url.scheme, url.netloc) != ('https', 'admin-fixture.invalid') or route.request.method != 'GET':
            route.abort()
            return
        path = (root / url.path.lstrip('/')).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            route.fulfill(status=404)
        elif url.path == '/js/vendor/supabase-2.45.4.min.js':
            route.fulfill(content_type='application/javascript', body=sdk)
        elif url.path == '/js/config/appConfig.js':
            route.fulfill(content_type='application/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert-fixture'};")
        else:
            mime = 'application/javascript' if path.suffix in ('.js', '.mjs') else mimetypes.guess_type(path)[0]
            route.fulfill(path=str(path), content_type=mime)

    with TemporaryDirectory() as home, sync_playwright() as tooling:
        browser = tooling.chromium.launch(executable_path=str(args.chromium), args=['--no-sandbox', '--disable-dev-shm-usage'], env={**os.environ, 'HOME': home})
        capture_count = 0
        redirect_checks = 0
        def capture(page, target):
            assert page.evaluate('''async () => {
                await document.fonts.load('400 16px "Noto Sans KR"', '우리 매물 잠실살이');
                await document.fonts.ready;
                return Array.from(document.fonts).some(face => face.family.includes('Noto Sans KR') && face.status === 'loaded');
            }'''), 'Korean font was not loaded'
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'Horizontal overflow: {target.name}'
            page.screenshot(path=str(target), full_page=True)
        for width in (360, 390, 1280):
            page = browser.new_page(viewport={'width': width, 'height': 900})
            page.route('**/*', lambda route: serve_with_sdk(route, SDK))
            page.goto(f'{ORIGIN}/admin/login.html')
            page.wait_for_url('**/admin/dashboard.html#dashboard')
            page.locator('#userName').filter(has_text='fixture@example.invalid').wait_for(state='attached')
            panel = page.get_by_role('navigation', name='관리자 메뉴')
            menu = page.get_by_role('button', name='메뉴', exact=True)
            if width <= 390:
                assert not panel.is_visible()
                menu.click()
                panel.get_by_text('준비 중', exact=True).click()
                assert panel.get_by_role('link').count() == 11
                assert panel.get_by_role('button', name='로그아웃').is_visible()
                page.keyboard.press('Escape')
                assert menu.evaluate('(item) => item === document.activeElement')
                assert not panel.is_visible()
            else:
                panel.get_by_text('준비 중', exact=True).click()
                assert panel.get_by_role('link').count() == 11
            for section in SECTIONS:
                if section != 'dashboard':
                    page.locator(f'[data-section="{section}"]').first.evaluate('(link) => link.click()')
                page.locator(f'#{section}-section').wait_for(state='visible')
                capture(page, args.out / f'{width}-{section}.png')
                capture_count += 1
            for name in PAGES:
                page.goto(f'{ORIGIN}/admin/{name}.html')
                assert urlsplit(page.url).path == f'/admin/{name}.html'
                page.locator('h1').first.wait_for()
                panel = page.get_by_role('navigation', name='관리자 메뉴')
                if width <= 390:
                    page.get_by_role('button', name='메뉴', exact=True).click()
                panel.get_by_text('준비 중', exact=True).click()
                assert panel.get_by_role('link').count() == 11
                assert panel.get_by_role('link', name='손님 문의').get_attribute('href') == 'dashboard.html#inquiries'
                assert panel.get_by_role('button', name='로그아웃').is_visible()
                if width <= 390:
                    page.keyboard.press('Escape')
                capture(page, args.out / f'{width}-{name}.png')
                capture_count += 1
            for name in RETIRED_PAGES:
                page.goto(f'{ORIGIN}/admin/{name}.html')
                page.wait_for_url('**/admin/dashboard.html#properties')
                page.locator('#properties-section').wait_for(state='visible')
                capture(page, args.out / f'{width}-retired-{name}.png')
                capture_count += 1
                redirect_checks += 1

            unauth = browser.new_page(viewport={'width': width, 'height': 900})
            unauth.route('**/*', lambda route: serve_with_sdk(route, UNAUTH_SDK))
            for name in RETIRED_PAGES:
                unauth.goto(f'{ORIGIN}/admin/{name}.html')
                unauth.wait_for_url('**/admin/login.html')
                redirect_checks += 1
            unauth.close()

            if width <= 390:
                exercise_listing(page)
                exercise_other_legacy_flows(page)
            page.close()
        browser.close()
    print(f'{capture_count} admin captures; {redirect_checks} retired-route auth checks; listing add/edit/close with 10 photos passed')


if __name__ == '__main__':
    main()
