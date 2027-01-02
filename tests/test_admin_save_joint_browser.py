"""Exercise joint-ledger saves using the dashboard and an in-memory RPC stub."""
import os
from pathlib import Path
import unittest

from tests.test_admin_help_browser import CHROME
from tests.test_admin_save_deals_browser import BASE, FIXTURE, expect, serve, sync_playwright

BACKEND = r'''
const fields = {transaction_type:'sale',neighborhood:'시험동',name:'기존 매물',sale_price:100,
 deposit:null,monthly_rent:null,source_office:'시험 부동산',received_on:'2026-12-01',
 status:'checking',area:null,floor:null,move_in:null,source_phone:null,memo:null,
 consent:'unchecked',consent_on:null,consent_method:null,photo_allowed:false};
const joint = globalThis.joint = {rows:[{...fields,id:'one'}, {...fields,id:'two',name:'다른 매물'}],
 calls:0,done:0,mode:'ok',reads:0,failRead:false};
const rpc = client.rpc.bind(client);
const dropped = {error:{code:'',message:'Failed to fetch'}};
client.rpc = (name,args) => {
 if (name==='pf_admin_joint_list') {
   joint.reads++;
   return joint.failRead ? dropped : {data:structuredClone(joint.rows)};
 }
 if (name==='pf_admin_joint_offices') return {data:{offices:[],shares:[]}};
 if (name!=='pf_admin_joint_save') return rpc(name,args);
 return (async () => {
   joint.calls++;
   const mode = joint.mode;
   if (mode==='slow') await new Promise(resolve=>setTimeout(resolve,2000));
   if (joint.breakRead) joint.failRead = true;
   joint.done++;
   if (mode==='reject') return {error:{code:'23514'}};
   if (mode==='offline') return dropped;
   const row = args.p_id ? joint.rows.find(row=>row.id===args.p_id) : {id:crypto.randomUUID()};
   Object.assign(row,args.p_values);
   if (!args.p_id) joint.rows.unshift(row);
   return mode==='drop' ? dropped : {data:structuredClone(row)};
 })();
};
'''


def joint_serve(route):
    if route.request.url == f'{BASE}/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript', body=FIXTURE.read_text() + BACKEND)
    if route.request.url.split('?')[0] == f'{BASE}/js/config/appConfig.js':
        return route.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};")
    return serve(route)


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class JointSaves(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        cls.addClassCleanup(cls.browser.close)

    def open(self, width, edit):
        ctx = self.browser.new_context(viewport={'width':width,'height':900}, service_workers='block')
        self.addCleanup(ctx.close)
        ctx.route('**/*', joint_serve)
        ctx.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = ctx.new_page()
        page.set_default_timeout(4000)
        page.goto(f'{BASE}/admin/dashboard.html#properties', wait_until='domcontentloaded', timeout=15000)
        page.get_by_role('tab', name='공동중개').click()
        host = page.locator('[data-admin-joint-ledger]')
        expect(host.get_by_role('heading', name='시험동 기존 매물')).to_be_visible()
        if edit:
            parent = host.locator('li').filter(has=page.get_by_role('heading', name='시험동 기존 매물'))
            parent.get_by_text('내용 수정', exact=True).click()
        else:
            parent = host
            host.get_by_text('받은 매물 기록하기', exact=True).click()
        form = parent.locator('form').first
        name = form.locator('[name=name]')
        name.fill('저장 시험')
        if not edit:
            for key,value in [('neighborhood','시험동'),('source_office','시험 부동산'),
                              ('received_on','2026-12-01'),('sale_price','100')]:
                form.locator(f'[name={key}]').fill(value)
        return page, host, form, name

    def exercise(self, width, edit, scenario):
        page, host, form, name = self.open(width,edit)
        save = form.get_by_role('button', name='저장',exact=True)
        notice = host.get_by_role('status')
        mode = lambda mode,fail=False: page.evaluate('([mode,breakRead])=>Object.assign(joint,{mode,breakRead,failRead:false})',[mode,fail])
        idle = lambda: expect(host).to_have_attribute('aria-busy','false')
        count = lambda: page.evaluate('joint.calls')
        saved = lambda: page.evaluate('joint.rows.filter(r=>r.name==="저장 시험").length')
        retry = lambda: (mode('ok'),save.click(),idle())
        try:
            if scenario == 'slow':
                mode('slow')
                save.dblclick(force=True)
                name.press('Enter')
                idle()
                self.assertEqual((count(),saved()),(1,1))
            elif scenario == 'reject':
                mode('reject')
                save.click()
                idle()
                expect(name).to_have_value('저장 시험')
                self.assertEqual((count(),saved()),(1,0))
                retry()
                self.assertEqual((count(),saved()),(2,1))
            elif scenario.startswith(('drop','offline')):
                outcome,_,read = scenario.partition('-')
                mode(outcome,read=='read')
                reads = page.evaluate('joint.reads')
                save.click()
                idle()
                self.assertGreater(page.evaluate('joint.reads'),reads)
                if read:
                    expect(notice).to_contain_text('확인하지 못했습니다')
                    expect(name).to_have_value('저장 시험')
                    retry()
                elif outcome == 'offline':
                    expect(name).to_have_value('저장 시험')
                    self.assertEqual(saved(),0)
                    retry()
                expect(notice).to_contain_text('공동중개 매물을 저장했습니다')
                self.assertEqual((count(),saved()),(1 if outcome=='drop' else 2,1))
            else:
                mode('slow')
                save.click()
                self.assertEqual(page.evaluate('[joint.calls,joint.done]'),[1,0])
                other = host.locator('li').filter(has=page.get_by_role('heading',name='시험동 다른 매물'))
                other.get_by_text('내용 수정',exact=True).click()
                draft = other.locator('[name=memo]')
                draft.fill('다른 매물에 쓰던 글')
                draft_handle = draft.element_handle()
                if scenario == 'menu':
                    page.evaluate('location.hash="deals"')
                    deals = page.locator('#deals-section')
                    expect(deals).to_be_visible()
                    search = deals.get_by_role('searchbox')
                    search.fill('다른 메뉴에서 찾던 글')
                idle()
                if scenario == 'menu':
                    expect(deals).to_be_visible()
                    expect(search).to_have_value('다른 메뉴에서 찾던 글')
                self.assertEqual(draft_handle.evaluate('e=>[e.isConnected,e.value]'),[True,'다른 매물에 쓰던 글'])
                self.assertEqual((count(),saved()),(1,1))
        finally:
            page.context.close()

    def test_joint_form_saves(self):
        scenarios = ('slow','reject','drop','offline','drop-read','offline-read','other','menu')
        chosen = os.environ.get('JOINT_SCENARIOS', ','.join(scenarios)).split(',')
        for width in (390,1280):
            for edit in (False,True):
                for scenario in chosen:
                    with self.subTest(width=width,edit=edit,scenario=scenario):
                        self.exercise(width,edit,scenario)
