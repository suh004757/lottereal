"""Imported-listing saves in Chromium, with a local in-memory RPC fixture."""
import json
import os
from functools import lru_cache
from pathlib import Path
import unittest

from tests.test_admin_help_browser import CHROME
from tests.test_admin_save_deals_browser import BASE, FIXTURE, expect, serve, sync_playwright
from tests.test_admin_imported_listings_browser import RPC_FIXTURE

BACKEND = r'''
const save = globalThis.importSave = {calls:0,done:0,reads:0,writes:0,mode:'ok',watch:'',readDown:false};
const testFacts = {address:'가상예시동 987-1',transaction_type:'전세',use:'다세대주택',deposit:23000,
 area:41.25,floor:3,total_floors:6,move_in:'즉시',rooms:2,baths:1,approved_on:'2015-03-10',
 parking:0,direction:'남향',direction_basis:'거실 기준',fee:0};
const sourceRow = (n,status) => ({id:`00000000-0000-4000-8000-00000000000${n}`,source:'zigbang',
 source_ref:`fixture-${n}`,status,updated_at:'2026-12-29T01:00:00Z',checks:[],unit_note:null,
 facts:{...testFacts,address:`가상예시동 987-${n}`}});
const [first,second] = [sourceRow(1,'waiting'),sourceRow(2,'waiting')];
imports.push(first,second);
save.fileRow = sourceRow(3,'waiting');
const normalRpc = client.rpc.bind(client);
const drop = {error:{code:'',message:'TypeError: Failed to fetch'}};
client.rpc = (name,args) => {
 if (['admin_import_listings','pf_admin_publish_imported_ad','admin_set_imported_listing','admin_set_listing_closed'].includes(name)) save.writes++;
 if (name==='admin_list_imported_listings' && args.p_limit>0) {
   save.reads++;
   if (save.readDown) return drop;
 }
 function apply() {
   const result = normalRpc(name,args);
   if (name==='pf_admin_publish_imported_ad' && !result.error) first.ad_ends_on = args.p_facts.ad_ends_on;
   return result;
 }
 if (name !== save.watch) return apply();
 return (async () => {
   save.calls++;
   const {mode} = save;
   if (mode==='slow') await new Promise(resolve=>setTimeout(resolve,2000));
   const result = mode==='reject' ? {error:{code:'23514'}} : mode==='offline' ? drop : apply();
   if (mode==='drop') save.readDown = save.breakRead;
   if (mode==='offline') save.readDown = save.breakRead;
   save.done++;
   return mode==='drop' ? drop : result;
 })();
};
'''
CASES = {
    'file': ('목록에 담기','admin_import_listings'),
    'publish': ('이 내용으로 공개하기','pf_admin_publish_imported_ad'),
    'end': ('거래 끝났어요','admin_set_imported_listing'),
    'close': ('거래 끝났어요','admin_set_listing_closed'),
    'later': ('나중에 볼게요','admin_set_imported_listing'),
    'undo': ('다시 확인할게요','admin_set_imported_listing'),
    'editor': ('지금도 있어요',''),
}


def import_serve(route):
    path = route.request.url.split('?')[0]
    if route.request.resource_type in ('image','font','media'):
        return route.abort()
    if path == f'{BASE}/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript', body=backend())
    if path == f'{BASE}/js/config/appConfig.js':
        return route.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};")
    return serve(route)


@lru_cache(maxsize=1)
def backend():
    return FIXTURE.read_text() + RPC_FIXTURE + BACKEND


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class ImportSaves(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME,args=['--no-sandbox'])
        cls.addClassCleanup(cls.browser.close)

    def exercise(self, width, case, scenario):
        label,rpc = CASES[case]
        with self.browser.new_context(viewport={'width':width,'height':900},service_workers='block') as ctx:
            ctx.route('**/*',import_serve)
            ctx.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
            page = ctx.new_page()
            page.set_default_timeout(3800)
            page.goto(f'{BASE}/admin/dashboard.html#imported-listings',wait_until='commit',timeout=15000)
            panel = page.locator('[data-imported-panel]')
            dialog = panel.locator('dialog')
            editor = page.locator('#unifiedListingEditor')
            row = lambda n: panel.locator('tbody tr').filter(has_text=f'가상예시동 987-{n}')
            button = lambda scope,name: scope.get_by_role('button',name=name,exact=True).first
            expect(row(1)).to_be_visible(timeout=12000)
            self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),width)
            draft = None
            scope = row(1)
            if case == 'file':
                scope = panel.locator('[data-imported-file-form]')
                panel.get_by_text('파일에서 불러오기',exact=True).click()
                draft = scope.locator('input')
                payload = page.evaluate('() => {const {status,id,updated_at,...data}=importSave.fileRow;return data;}')
                draft.set_input_files({'name':'sample.json','mimeType':'application/json','buffer':json.dumps([payload]).encode()})
            elif case in ('close','undo'):
                page.evaluate('''c => Object.assign(importFixture.imports[0], c==='close' ?
                    {status:'posted',listing_id:importFixture.imports[0].id,open_ad_stage:'ad_unconfirmed'} : {status:'later'})''',case)
                button(panel,'다시 불러오기').click()
            elif case == 'publish':
                button(scope,'광고 중인 그대로 올리기').click()
                scope = dialog
                draft = dialog.get_by_label('광고 끝나는 날')
                date = draft.get_attribute('min')
                assert date
                draft.fill(date)
            if scenario == 'detail' and case in ('end','close','later','undo'):
                button(row(1),'가상예시동 987-1').click()
                scope = panel.locator('.board-subject').locator('..')
            control = button(scope,label)
            control.wait_for()
            if not rpc:
                control.dblclick(force=True)
                expect(editor).to_be_visible()
                expect(editor.locator('[name=address]')).to_have_value('가상예시동 987-1')
                self.assertEqual(page.evaluate('importSave.writes'),0)
                print('EDITOR',width,'열기만 함; 쓰기 없음',flush=True)
                return
            draft_value = draft.input_value() if draft else None
            watch = lambda mode,broken=False: page.evaluate('([watch,mode,breakRead])=>Object.assign(importSave,{watch,mode,breakRead})',[rpc,mode,broken])
            counts = lambda: page.evaluate('[importSave.calls,importSave.done,importSave.reads]')
            saved = lambda: page.evaluate('''c => {
                const row=importFixture.imports[0];
                if(c==='file') return importFixture.imports.filter(r=>r.source_ref==='fixture-3').length;
                if(c==='close') return +(row.open_ad_stage==='withdrawn');
                return +(row.status===({publish:'posted',end:'ended',later:'later',undo:'waiting'})[c]);
            }''',case)
            settle = lambda n: (page.wait_for_function('n=>importSave.done>=n',arg=n),page.wait_for_timeout(130))
            base_reads = counts()[2]
            mode = scenario.split('-')[0] if scenario in ('reject','drop','offline','drop-read','offline-read') else 'slow'
            watch(mode,scenario.endswith('-read'))
            first = control.element_handle()
            control.click()
            if scenario == 'slow':
                first.evaluate('e=>e.click()')
                if draft:
                    draft.press('Enter',timeout=800)
            next_heading = None
            other_draft = None
            if scenario in ('other','detail','menu'):
                page.wait_for_function('() => importSave.calls === 1')
                self.assertEqual(counts()[:2],[1,0])
                if scenario == 'menu':
                    page.evaluate('location.hash="deals"')
                    target = page.locator('#deals-section')
                    expect(target).to_be_visible()
                    other_draft = target.get_by_role('searchbox')
                    if case != 'publish':
                        other_draft.fill('다른 메뉴에서 찾던 글')
                else:
                    other_id = page.evaluate('importFixture.imports[1].id')
                    page.evaluate('id=>location.hash=`imported-listings/${id}`',other_id)
                    target = panel.get_by_role('heading',name='가상예시동 987-2')
                    expect(target).to_be_visible()
                    next_heading = target.element_handle()

            settle(1)
            notice = (dialog if case=='publish' and dialog.is_visible() else panel)
            text = ' / '.join(t for t in notice.locator('[role=status]:visible').all_inner_texts() if t.strip())
            kept = draft is None or (draft.is_visible() and draft.input_value()==draft_value)
            before = (counts()[0],saved(),counts()[2]-base_reads)
            if scenario in ('other','detail','menu'):
                extra = [target.is_visible(), next_heading.evaluate('e=>e.isConnected') if next_heading else other_draft.input_value() if other_draft and case!='publish' else None, dialog.is_visible()]
            elif scenario in ('reject','drop','offline','drop-read','offline-read'):
                watch('ok')
                page.evaluate('importSave.readDown=false')
                if control.is_visible() and control.is_enabled():
                    control.click()
                    page.wait_for_timeout(230)
                extra = [kept,counts()[0],saved()]
            else:
                extra = None
            print('SAVE',width,case,scenario,before,extra,text,flush=True)
            if os.environ.get('IMPORT_OBSERVE'):
                return
            self.assertEqual(before[0],1)
            expected = 0 if mode in ('reject','offline') else 1
            self.assertEqual(before[1],expected)
            if scenario in ('other','detail','menu'):
                self.assertEqual(extra,[True,True if next_heading else None if case=='publish' else '다른 메뉴에서 찾던 글',False])
            if mode in ('reject','offline') or scenario.endswith('-read'):
                self.assertTrue(extra[0])
                self.assertEqual(extra[1:],[1 if mode=='drop' else 2,1])
            if mode=='drop' and not scenario.endswith('-read'):
                self.assertEqual(extra[1:],[1,1])
                self.assertNotIn('못했습니다',text)
            if mode in ('drop','offline'):
                self.assertGreater(before[2],0)

    def test_import_buttons(self):
        cases = os.environ.get('IMPORT_CASES',','.join(CASES)).split(',')
        for width in (390,1280):
            for case in cases:
                scenarios = ('slow',) if case=='editor' else ('slow','reject','drop','offline','drop-read','offline-read','other','menu')
                if case in ('end','close','later','undo'):
                    scenarios += ('detail',)
                for scenario in os.environ.get('IMPORT_SCENARIOS',','.join(scenarios)).split(','):
                    with self.subTest(width=width,case=case,scenario=scenario):
                        self.exercise(width,case,scenario)
