import os
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, QuietHandler, sync_playwright

FONTS = ('https://fonts.googleapis.com/', 'https://fonts.gstatic.com/')
MOUNT = '''async () => {
  const {mountListingNotes} = await import('/js/adminListingNotes.mjs');
  const rows = []; let fail = false;
  globalThis.calls = []; globalThis.breakNext = () => {fail = true;};
  const notes = mountListingNotes({async rpc(name, args = {}) {
    calls.push(name);
    if (name === 'pf_admin_listing_notes') return structuredClone(rows);
    if (fail) {fail = false; throw new Error('down');}
    if (name === 'pf_admin_listing_note_add') rows.unshift({id:`n${rows.length}`,listing_id:args.p_listing,body:args.p_body,at:'2027-01-01T05:00:00Z',mine:true,by:null});
    if (name === 'pf_admin_listing_note_hide') rows.splice(rows.findIndex(row => row.id === args.p_note),1);
    return true;
  }});
  await notes.refresh();
  document.body.append(notes.button({id:'a',title:'예시 빌라'}),notes.button({id:'b',title:'다른 집'}));
}'''


@unittest.skipUnless(sync_playwright and (os.environ.get('LOTTEREAL_E2E_CHROME') or Path(CHROME).is_file()), 'Chromium required')
class ListingNotesBrowserTests(unittest.TestCase):
    def test_write_read_hide(self):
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
        ctx.route('**/notes-test.html', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">'
                  ''.join(f'<link rel="stylesheet" href="{name}">' for name in ('/style.css', '/css/admin.css', '/css/admin-dashboard.css', '/css/admin-theme.css', '/css/admin-workspace.css', '/css/admin-redesign.css', '/css/admin-simple.css')) + '<body class="admin-dashboard-shell"></body></html>'))
        page = ctx.new_page()
        page.set_default_timeout(8000)
        page.goto(base + '/notes-test.html')
        page.evaluate(MOUNT)
        page.on('dialog', lambda d: d.accept())
        first, second = page.locator('.admin-listing-note').all()
        expect(first).to_have_text('메모 남기기')
        first.click()
        dialog = page.get_by_role('dialog')
        field = dialog.get_by_label('새 메모')
        field.fill('열쇠는 사무실 <b>서랍</b>')
        page.evaluate('breakNext()')
        dialog.get_by_role('button', name='메모 저장').click()
        expect(dialog.get_by_role('status')).to_contain_text('쓴 글은 그대로')
        self.assertIn('열쇠', field.input_value())
        dialog.get_by_role('button', name='메모 저장').click()
        expect(dialog.get_by_role('listitem')).to_have_count(1)
        expect(dialog.get_by_role('listitem')).to_contain_text('열쇠는 사무실 <b>서랍</b>')
        self.assertEqual(field.input_value(), '')
        if captures := os.environ.get('OFFICE_CAPTURES'):
            page.screenshot(path=f'{captures}/notes-{width}.png')
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        dialog.get_by_role('button', name='닫기').click()
        expect(first).to_have_text('메모: 열쇠는 사무실 <b>서랍</b>')
        self.assertGreaterEqual(first.bounding_box()['height'], 44)
        second.click()
        expect(dialog.get_by_role('listitem')).to_have_count(0)
        dialog.get_by_role('button', name='닫기').click()
        first.click()
        dialog.get_by_role('button', name='지우기').click()
        expect(dialog.get_by_role('listitem')).to_have_count(0)


if __name__ == '__main__':
    unittest.main()
