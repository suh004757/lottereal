"""Exercise the real admin controls with in-browser fixtures and no network."""
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_admin_listing_paste_browser import BASE, expect

HTML = '''<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/css/admin-dashboard.css"><link rel="stylesheet" href="/css/admin-redesign.css">
<body class="admin-dashboard-shell"></body></html>'''
MOUNT = '''async action => {
  const {mountAdminPortalPosting} = await import('/js/adminPortalPosting.mjs');
  const items = ['가짜 매물 1','가짜 매물 2'].map((title,i) => ({id:`test-${i}`,title,property_type:'전세',deposit:50000}));
  const start = {listing_id:items[0].id,portal:'zigbang',state:action==='updated'?'update':'remove',
    posted_at:'2027-01-01T00:00:00Z',listing_number:'기존 번호',listing_url:null};
  const audit = globalThis.audit = {calls:[],history:[],rows:action==='posted'?[]:[start],done:0,reads:0,mode:'ok'};
  const drop = () => Object.assign(new Error('fixture disconnected'),{code:''});
  const portal = mountAdminPortalPosting({loadDetails:async () => ({joint:null,terms:{}}),
    async rpc(name,args) {
      if (name==='admin_list_portal_postings') {
        audit.reads++;
        if (audit.failRead) throw drop();
        return structuredClone(audit.rows.filter(r => args.p_listing_id ? r.listing_id===args.p_listing_id : ['update','remove'].includes(r.state)));
      }
      audit.calls.push(args);
      const {mode} = audit;
      if (mode==='slow') await new Promise(done => setTimeout(done,2000));
      audit.done++;
      if (mode==='error') throw Object.assign(new Error('fixture rejected'),{code:'23514'});
      if (mode==='offline') throw drop();
      audit.history.push(args);
      const row = audit.rows.find(r => r.listing_id===args.p_listing_id && r.portal===args.p_portal)
        || audit.rows[audit.rows.push({listing_id:args.p_listing_id,portal:args.p_portal})-1];
      row.state = args.p_action==='removed' ? 'removed' : 'posted';
      if (args.p_action==='posted') row.posted_at = '2027-01-02T00:00:00Z';
      row.listing_number = args.p_listing_number ?? row.listing_number ?? null;
      row.listing_url = args.p_listing_url ?? row.listing_url ?? null;
      if (mode==='drop') throw drop();
    }});
  for (const item of items) {
    const button = document.createElement('button'); button.textContent = item.title;
    button.onclick = () => portal.open(item); document.body.append(button);
  }
  const menu = document.createElement('button'); menu.textContent = '내려야 할 광고';
  menu.onclick = () => portal.openReminders('remove'); document.body.append(menu);
  if (action==='removed') menu.click(); else portal.open(items[0]);
}'''


def serve(route):
    url = route.request.url
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    path = urlsplit(url).path
    if path == '/office-save-fixture.html':
        return route.fulfill(content_type='text/html',body=HTML)
    asset = PUBLIC / path.lstrip('/')
    mime = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'}
    if asset.suffix in mime and asset.resolve().is_relative_to(PUBLIC) and asset.is_file():
        return route.fulfill(path=asset,content_type=mime[asset.suffix])
    return route.abort()


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class OfficeSaveBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME,args=['--no-sandbox','--disable-dev-shm-usage'])
        cls.addClassCleanup(cls.browser.close)

    def test_portal_records(self):
        for width in (390,1280):
            for action, label in [('posted','올렸어요'),('updated','고쳤어요'),('removed','내렸어요')]:
                for scenario in ('drop','double','rejected','offline','drop-read','offline-read','late'):
                    with self.subTest(width=width,action=action,scenario=scenario):
                        with self.browser.new_context(viewport={'width':width,'height':900},service_workers='block') as ctx:
                            ctx.route('**/*',serve)
                            page = ctx.new_page()
                            page.set_default_timeout(3800)
                            errors = []
                            page.on('pageerror',lambda error: errors.append(str(error)))
                            page.goto(f'{BASE}/office-save-fixture.html')
                            page.evaluate(MOUNT,action)
                            self.exercise(page,action,label,scenario)
                            self.assertEqual(errors,[])

    def exercise(self,page,action,label,scenario):
        dialog = page.get_by_role('dialog')
        zig = dialog.locator('.admin-portal-row').filter(has=page.get_by_role('heading',name='직방',exact=True))
        save = zig.get_by_role('button',name=label,exact=True)
        draft = zig.get_by_label('매물번호 (선택)') if action=='posted' else None
        status = dialog.get_by_role('status')
        permission = dialog.get_by_label('다른 곳에 광고해도 되는 매물인지 확인했어요.')
        if action!='removed':
            permission.check()
        if draft is not None:
            draft.fill('시험 번호')
        mode = {'double':'slow','late':'slow','rejected':'error'}.get(scenario,scenario.split('-')[0])
        page.evaluate('([mode,failRead]) => Object.assign(audit,{mode,failRead})',[mode,scenario.endswith('-read')])
        if scenario=='double':
            save.dblclick()
            if draft is not None:
                page.keyboard.press('Enter')
        else:
            save.click()
        if scenario=='drop':
            page.wait_for_function('audit.done === 1')
            if '닫고 다시 열어' in status.inner_text():
                page.evaluate('audit.mode="ok"')
                save.click()
                page.wait_for_function('audit.done === 2')
                self.assertEqual(page.evaluate('audit.history.length'),1,'retry added a duplicate record')
        if scenario=='late':
            page.wait_for_function('audit.calls.length === 1')
            dialog.get_by_role('button',name='닫기').click()
            page.get_by_role('button',name='가짜 매물 2').click()
            next_draft = zig.get_by_label('매물번호 (선택)')
            next_draft.fill('다른 매물 초안')
            page.wait_for_function('audit.done === 1')
            expect(next_draft).to_have_value('다른 매물 초안')
            expect(dialog.get_by_role('heading',name='다른 곳에도 올리기')).to_be_visible()
        elif scenario in ('rejected','offline','offline-read','drop-read'):
            expect(status).to_contain_text('확인하지 못했습니다' if scenario.endswith('-read') else '기록하지 못했습니다')
            if draft is not None:
                expect(draft).to_have_value('시험 번호')
            if scenario.endswith('-read'):
                save.click()
                expect(status).to_contain_text('확인하지 못했습니다')
                self.assertEqual(page.evaluate('audit.calls.length'),1)
            page.evaluate('Object.assign(audit,{mode:"ok",failRead:false})')
            save.click()
        if scenario!='late':
            if action=='removed':
                expect(status).to_contain_text('남은 일이 없어요')
            else:
                expect(zig.locator('strong')).to_have_text('올렸어요')
            if draft is not None:
                expect(zig.get_by_text('매물번호 시험 번호',exact=True)).to_be_visible()
        count = page.evaluate('audit.calls.length')
        self.assertEqual(count,2 if scenario in ('rejected','offline','offline-read') else 1)
        self.assertEqual(page.evaluate('audit.history.map(row=>row.p_action)'),[action])
        print('SAVE',action,scenario,count,'write attempts',flush=True)
