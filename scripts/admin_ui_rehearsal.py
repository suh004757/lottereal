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
function query(){return new Proxy({}, {get:(_,name)=>{
  if(name==='then') return resolve=>resolve(ok([]));
  if(name==='single'||name==='maybeSingle') return async()=>ok(null);
  return ()=>query();
}});}
globalThis.supabase={createClient:()=>({auth,from:()=>query(),rpc:async()=>ok([])})};
'''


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
            route.fulfill(content_type='application/javascript', body="export const APP_CONFIG={SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert-fixture'};")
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
            page.close()
        browser.close()
    print(f'{2 * (len(SECTIONS) + len(PAGES))} admin captures')


if __name__ == '__main__':
    main()
