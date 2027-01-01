import os
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

FONTS = ('https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')
MOUNT = '''async () => {
  const {mountAdminPortalPosting} = await import('/js/adminPortalPosting.mjs');
  const rows = [];
  globalThis.portalSaves = [];
  const item = {id:'00000000-0000-4000-8000-000000000050',title:'채광 좋은 집',description:'역에서 가깝습니다.\\n101동 403호',property_type:'전세',deposit:50000,images:[]};
  const portal = mountAdminPortalPosting({findListing:() => item,onChanged() {},
    loadDetails:async () => ({joint:null,terms:{area:59,floor:5,total_floors:15,rooms:3}}),
    async rpc(name, args) {
      if (name === 'admin_list_portal_postings') return structuredClone(rows);
      portalSaves.push(args);
      const row = rows.find(entry => entry.portal === args.p_portal) || rows[rows.push({portal:args.p_portal,listing_id:item.id}) - 1];
      Object.assign(row,{state:args.p_action === 'removed' ? 'removed' : 'posted',posted_at:'2026-12-27T01:00:00Z',listing_number:args.p_listing_number});
    }});
  portal.open(item);
}'''


@unittest.skipUnless(sync_playwright and (os.environ.get('LOTTEREAL_E2E_CHROME') or Path(CHROME).is_file()), 'Chromium required')
class PortalBrowserTests(unittest.TestCase):
    def test_copy_record_and_removal(self):
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC))) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
                    for width in (390, 1280):
                        with self.subTest(width=width), browser.new_context(viewport={'width': width, 'height': 900}) as ctx:
                            self.exercise(ctx, f'http://127.0.0.1:{server.server_port}', width)
                    browser.close()
            finally:
                server.shutdown()
                thread.join()

    def exercise(self, ctx, base, width):
        from playwright.sync_api import expect
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith((base + '/',) + FONTS) else r.abort())
        ctx.route('**/portal-test.html', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">'
                  ''.join(f'<link rel="stylesheet" href="{name}">' for name in ('/style.css', '/css/admin.css', '/css/admin-dashboard.css', '/css/admin-theme.css', '/css/admin-workspace.css', '/css/admin-redesign.css', '/css/admin-simple.css')) + '<body class="admin-dashboard-shell"></body></html>'))
        page = ctx.new_page()
        page.set_default_timeout(8000)
        page.goto(base + '/portal-test.html')
        page.evaluate(MOUNT)
        dialog = page.get_by_role('dialog')
        sections = dialog.locator('.admin-portal-row')
        expect(sections).to_have_count(3)
        save = sections.first.get_by_role('button', name='올렸어요')
        expect(save).to_be_disabled()
        text = dialog.get_by_label('광고 글', exact=True)
        self.assertIn('전용면적: 59㎡', text.input_value())
        dialog.get_by_role('button', name='글 복사', exact=True).click()
        expect(dialog.get_by_role('status')).to_contain_text('확인 칸을 눌러 주세요')
        dialog.get_by_role('button', name='손님 카톡').click()
        self.assertIn('안녕하세요, 롯데공인중개사사무소입니다.', text.input_value())
        self.assertNotIn('403호', text.input_value())
        expect(dialog.get_by_text('1줄은 뺐어요')).to_be_visible()
        expect(dialog.get_by_text('101동 403호')).to_have_count(0)
        if captures := os.environ.get('LOTTEREAL_ALERT_CAPTURES'):
            page.screenshot(path=f'{captures}/portal-{width}.png')
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        dialog.get_by_label('다른 곳에 광고해도 되는 매물인지 확인했어요.').check()
        sections.first.get_by_label('매물번호 (선택)').fill('123')
        save.click()
        expect(sections.first.get_by_text('매물번호 123')).to_be_visible()
        sections.first.get_by_role('button', name='내렸어요').click()
        page.wait_for_function("portalSaves.map(row => row.p_action).join() === 'posted,removed'")


if __name__ == '__main__':
    unittest.main()
