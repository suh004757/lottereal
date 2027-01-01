"""Connecting an admin's own Telegram from the alert screen. Invented data; no server is contacted."""
import os
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import unittest

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class MessengerBrowserTests(unittest.TestCase):
    def test_connect(self):
        from playwright.sync_api import expect
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC)))
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        config = (PUBLIC / 'js/alertConfig.mjs').read_text(encoding='utf-8')
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
            for width, bot in ((360, 'fixture_bot'), (1280, 'fixture_bot'), (1280, ''), (1280, 'late_bot')):
                with self.subTest(width=width, bot=bot), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                    ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
                    ctx.route('**/functions/v1/telegram-bot', lambda route: route.fulfill(status=503 if bot == 'late_bot' else 200, body='', headers={'access-control-allow-origin': '*'}))
                    js = lambda text: lambda route: route.fulfill(content_type='text/javascript', body=text)
                    ctx.route('**/js/alertConfig.mjs*', js(config.replace("'lotterealestate_bot'", f"'{bot}'")))
                    ctx.route('**/js/services/authService.js*', js("export const getCurrentSessionUser=async()=>({id:'x',app_metadata:{role:'admin'}}),signOutAdmin=async()=>{};"))
                    ctx.route('**/js/config/supabaseConfig.js*', js('''window.calls=[];let linked=false;window.link=()=>{linked=true;};
                      export const getSupabaseClient=()=>({rpc:async(name,args)=>{
                        if(name!=='pf_admin_messenger') return {data:[]};
                        window.calls.push(args.p_action); if(args.p_action==='stop') linked=false;
                        return {data:args.p_action==='code'?{code:'a'.repeat(64)}:linked?{channel:'telegram'}:{}};}});'''))
                    page = ctx.new_page(); page.set_default_timeout(7000); page.on('dialog', lambda d: d.accept())
                    page.goto(base + '/admin/alert-recipients.html')
                    section = page.locator('[data-messenger]')
                    self.assertFalse(section.get_by_role('button').first.is_visible())
                    section.locator('summary').click()  # Kakao comes first; this stays folded.
                    if bot != 'fixture_bot':
                        expect(section.get_by_text('아직 준비 중입니다.', exact=False)).to_be_visible()
                        self.assertEqual((section.get_by_role('button').count(), page.evaluate('window.calls')), (0, []))
                        continue
                    section.get_by_role('button', name='내 텔레그램 연결').click()
                    link = section.get_by_role('link', name='텔레그램 열고 시작 누르기')
                    expect(link).to_have_attribute('href', 'https://t.me/fixture_bot?start=' + 'a' * 64)
                    self.assertGreaterEqual(link.bounding_box()['height'], 44)
                    self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
                    if out := os.environ.get('OFFICE_CAPTURES'):
                        section.screenshot(path=f'{out}/messenger-{width}.png')
                    page.evaluate('window.link()')
                    section.get_by_role('button', name='연결됐는지 확인').click()
                    expect(section.get_by_text('내 텔레그램이 연결돼 있습니다.')).to_be_visible()
                    section.get_by_role('button', name='연결 끊기').click()
                    expect(section.get_by_role('button', name='내 텔레그램 연결')).to_be_visible()
                    self.assertEqual(page.evaluate('window.calls'), ['status', 'code', 'status', 'stop', 'status'])
            browser.close()


if __name__ == '__main__':
    unittest.main()
