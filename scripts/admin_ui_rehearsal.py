"""Render real admin pages against an isolated, in-browser fixture; no backend traffic."""
import argparse
import mimetypes
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ORIGIN = 'https://admin-fixture.invalid'
SECTIONS = ('dashboard', 'properties', 'inquiries', 'reports', 'pf-requests', 'pf-listings', 'pf-contracts', 'pf-metrics', 'pf-intake', 'pf-offices', 'pf-member-queue')
PAGES = ('intake', 'family-listings', 'report-editor')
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
globalThis.supabase={createClient:()=>({auth,from:query,rpc:(name,args)=>{
 if(name==='admin_list_property_listings') return query('property_listings');
 if(name==='admin_set_inquiry_status') tables.inquiries.find(r=>r.id===args.p_inquiry_id).status=args.p_status;
 return Promise.resolve(ok(name==='pf_admin_m1_ready'?false:[]));
}})};
'''


def exercise_legacy(page):
    page.goto(f'{ORIGIN}/admin/dashboard.html?seeded#properties')
    page.locator('#addPropertyBtn').click()
    form = page.locator('#propertyForm')
    form.locator('[name=title]').fill('합성 신규 매물')
    form.locator('[name=transactionType]').select_option(label='매매')
    form.locator('[name=price]').fill('42000')
    form.get_by_role('button', name='저장', exact=True).click()
    listings = page.locator('[data-admin-listings]')
    listings.get_by_text('합성 신규 매물', exact=True).wait_for(timeout=8000)
    listings.locator('[data-edit]').click()
    form.locator('[name=title]').fill('합성 수정 매물')
    form.get_by_role('button', name='저장', exact=True).click()
    listings.get_by_text('합성 수정 매물', exact=True).wait_for(timeout=8000)
    page.evaluate("location.hash='inquiries'")
    inquiries = page.locator('[data-admin-inquiries]')
    inquiries.locator('button[data-status]').click(timeout=8000)
    inquiries.get_by_text('읽음', exact=True).wait_for(timeout=8000)
    inquiries.get_by_role('row').filter(has_text='합성 문의인').click()
    page.locator('#inquiryComment').fill('합성 코멘트')
    page.get_by_role('button', name='코멘트 추가').click()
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

    def serve(route):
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
            route.fulfill(content_type='application/javascript', body=SDK)
        elif url.path == '/js/config/appConfig.js':
            route.fulfill(content_type='application/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert-fixture'};")
        else:
            mime = 'application/javascript' if path.suffix in ('.js', '.mjs') else mimetypes.guess_type(path)[0]
            route.fulfill(path=str(path), content_type=mime)

    with TemporaryDirectory() as home, sync_playwright() as tooling:
        browser = tooling.chromium.launch(executable_path=str(args.chromium), args=['--no-sandbox', '--disable-dev-shm-usage'], env={**os.environ, 'HOME': home})
        for width in (390, 1280):
            page = browser.new_page(viewport={'width': width, 'height': 900})
            page.route('**/*', serve)
            page.goto(f'{ORIGIN}/admin/dashboard.html')
            page.locator('#userName').filter(has_text='fixture@example.invalid').wait_for(state='attached')
            panel = page.get_by_role('navigation', name='관리자 메뉴')
            if page.locator('[data-admin-navigation]').count():
                menu = page.get_by_role('button', name='메뉴', exact=True)
                if width == 390:
                    assert not panel.is_visible()
                    menu.click()
                    assert panel.get_by_role('link').count() == 13
                    assert panel.get_by_role('button', name='로그아웃').is_visible()
                    page.keyboard.press('Escape')
                    assert menu.evaluate('(item) => item === document.activeElement')
                    assert not panel.is_visible()
                else:
                    assert panel.get_by_role('link').count() == 13
            for section in SECTIONS:
                if section != 'dashboard':
                    page.locator(f'[data-section="{section}"]').first.evaluate('(link) => link.click()')
                page.locator(f'#{section}-section').wait_for(state='visible')
                page.screenshot(path=str(args.out / f'{width}-{section}.png'), full_page=True)
            for name in PAGES:
                page.goto(f'{ORIGIN}/admin/{name}.html')
                assert urlsplit(page.url).path == f'/admin/{name}.html'
                page.locator('h1').first.wait_for()
                panel = page.get_by_role('navigation', name='관리자 메뉴')
                if page.locator('[data-admin-navigation]').count():
                    if width == 390:
                        page.get_by_role('button', name='메뉴', exact=True).click()
                    assert panel.get_by_role('link').count() == 13
                    assert panel.get_by_role('link',name='문의 관리').get_attribute('href') == 'dashboard.html#inquiries'
                    assert panel.get_by_role('button', name='로그아웃').is_visible()
                    if width == 390:
                        page.keyboard.press('Escape')
                page.screenshot(path=str(args.out / f'{width}-{name}.png'), full_page=True)
            if width == 390:
                exercise_legacy(page)
            page.close()
        browser.close()
    print(f'{2 * (len(SECTIONS) + len(PAGES))} admin captures')


if __name__ == '__main__':
    main()
