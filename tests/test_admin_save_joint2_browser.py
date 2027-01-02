"""Joint ledger buttons and linked editor, served entirely by Playwright routes."""
import os
from pathlib import Path
import unittest
from typing import Any

from tests import test_admin_save_joint_browser as base

EXTRA = r'''
const audit = window.audit = {calls:[],done:0,reads:0,mode:'ok',failRead:false};
const offices = [{id:'a',name:'시험 부동산'},{id:'b',name:'다른 사무소'}];
const shares = [];
const linked = {id:'00000000-0000-4000-8000-000000000020',title:'연결 시험',address:'서울 송파구 삼전동 1',price:100,property_type:'매매',currency:'KRW',images:[],closed_at:null};
const {rows: ledger} = joint;
const first = ledger[0];
Object.assign(first,{status:'available',consent:'allowed',consent_on:'2026-12-01',consent_method:'phone'});
window.setup = action => {
  if (action==='restore') first.hidden_at = '2026-12-01';
  if (action==='stop') shares.push({joint_id:'one',office_id:'b',office_name:'다른 사무소'});
  if (action==='edit') {first.listing_id=linked.id;rows.push(linked);}
};
setup(window.testJointAction);
async function write(name, apply) {
  audit.calls.push(name);
  const {mode} = audit;
  if (mode==='slow') await new Promise(r=>setTimeout(r,2000));
  audit.done++;
  if (mode==='reject') return {error:{code:'23514',message:'시험 거절'}};
  if (mode==='offline') return dropped;
  const result = apply();
  return mode==='drop' ? dropped : result;
}
const jointRpc = client.rpc;
client.rpc = (name,a) => {
  if (name==='pf_admin_joint_list' || name==='pf_admin_joint_offices') {
    audit.reads++;
    if (audit.failRead) return dropped;
    if (name==='pf_admin_joint_offices') return {data:structuredClone({offices,shares})};
  }
  if (name==='pf_admin_joint_set_hidden') return write('hidden',()=>{
    first.hidden_at = a.p_hidden ? new Date().toISOString() : null;
    return {data:null};
  });
  if (name==='pf_admin_joint_share') return write('share',()=>{
    const i=shares.findIndex(s=>s.joint_id===a.p_id && s.office_id===a.p_office);
    if (i<0 && a.p_on) shares.push({joint_id:a.p_id,office_id:a.p_office,office_name:offices.find(o=>o.id===a.p_office).name});
    if (i>=0 && !a.p_on) shares.splice(i,1);
    return {data:null};
  });
  if (name==='pf_admin_joint_create_listing') return write('create',()=>{
    if (first.listing_id) return {error:{code:'23505'}};
    first.listing_id=a.p_listing.id; rows.push(a.p_listing);
    return {data:first.listing_id};
  });
  return jointRpc(name,a);
};
const fromTable = client.from.bind(client);
client.from = table => {
  const q = fromTable(table);
  if (table!=='property_listings') return q;
  return new Proxy({}, {get(_,k){
    if (k!=='update') return q[k];
    return patch => ({eq: (key,id) => {
      const run = () => write('update',()=>q.update(patch).eq(key,id).select().single());
      return {then:(ok,no)=>run().then(ok,no),select:()=>({single:run})};
    }});
  }});
};
window.applied = action => ({hide:!!first.hidden_at,restore:!first.hidden_at,
  start:shares.some(s=>s.office_id==='b'),stop:!shares.length,
  create:rows.length===1 && !!first.listing_id,edit:linked.title==='고친 시험'})[action];
'''

LABELS = {'hide':'숨기기','restore':'복원','start':'이 매물 함께 보기','stop':'다른 사무소에 그만 보여 주기',
          'create':'손님에게 보낼 화면 만들기','edit':'만든 화면 고치기'}
MODES = ('slow','reject','drop','offline','drop-read','offline-read','late')


def serve(route):
    if route.request.url == f'{base.BASE}/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript',body=base.FIXTURE.read_text()+base.BACKEND+EXTRA)
    return base.joint_serve(route)


@unittest.skipUnless(base.sync_playwright and Path(base.CHROME).is_file(), 'Chromium required')
class Joint2Saves(unittest.TestCase):
    browser: Any
    @classmethod
    def setUpClass(cls):
        base.JointSaves.setUpClass.__func__(cls)

    def page(self, ctx, action):
        ctx.route('**/*', serve)
        ctx.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = ctx.new_page()
        page.set_default_timeout(3500)
        page.add_init_script(f'window.testJointAction={action!r}')
        page.on('dialog',lambda d: d.accept())
        page.goto(f'{base.BASE}/admin/dashboard.html#properties',wait_until='domcontentloaded',timeout=15000)
        page.wait_for_function('() => Boolean(window.setup)')

        page.get_by_role('tab',name='공동중개').click()
        host = page.locator('[data-admin-joint-ledger]')
        host.get_by_role('heading',name='시험동 다른 매물').wait_for()
        return page,host

    def exercise(self, ctx, action, scenario):
        page,host = self.page(ctx,action)
        card = host.locator('li').filter(has=page.get_by_role('heading',name='시험동 기존 매물'))
        if action=='restore':
            host.locator('[name=joint_status]').select_option('hidden')
        if action in ('start','stop'):
            card.locator('summary').filter(has_text='가입한 사무소와 함께 보기').click()
        draft = None
        if action=='start':
            draft = card.locator('[name=share_office]')
            draft.select_option('b')
        button = card.get_by_role('button',name=LABELS[action],exact=True)
        notice = host.get_by_role('status')
        editor = page.locator('#unifiedListingEditor')
        if action in ('create','edit'):
            button.click()
            editor.wait_for()
            if action=='create':
                editor.locator('[name=address]').fill('서울 송파구 삼전동 1')
            editor.get_by_role('button',name='4. 사진',exact=True).click()
            draft = editor.locator('[name=title]')
            draft.fill('고친 시험')
            editor.get_by_role('button',name='5. 확인',exact=True).click()
            button = editor.locator('button[type=submit]')
            notice = editor.locator('#propertyFormMessage')
        initial = draft.input_value() if draft else None
        mode = lambda value,fail=False: page.evaluate('([mode,failRead])=>Object.assign(audit,{mode,failRead})',[value,fail])
        state = lambda: page.evaluate('action=>[audit.calls.length,audit.reads,applied(action)]',action)
        ledger_action = action not in ('create','edit')
        reads = state()[1]
        mode('slow' if scenario=='late' else scenario.split('-')[0],scenario.endswith('-read'))
        if scenario=='slow':
            handle = button.element_handle()
            button.click()
            handle.evaluate('el=>el.click()')
            if draft:
                draft.press('Enter')
        else:
            button.click()
        page.wait_for_function('() => audit.calls.length>0')
        nav = None
        if scenario=='late':
            if action=='restore':
                host.locator('[name=joint_status]').select_option('all')
            if action not in ('create','edit'):
                other = host.locator('li').filter(has=page.get_by_role('heading',name='시험동 다른 매물'))
                other.get_by_text('내용 수정',exact=True).click()
                other.locator('[name=memo]').fill('다른 매물 메모')
                nav = other.locator('[name=memo]').element_handle()
            page.evaluate('location.hash="deals"')
            page.locator('#deals-section').wait_for()
            page.locator('#deals-section').get_by_role('searchbox').fill('다른 메뉴 글')
        page.wait_for_function('() => audit.done>=1')
        page.wait_for_timeout(180)
        before = state()
        message = notice.text_content() if notice.count() else ''
        kept = draft is None or (draft.count()>0 and draft.input_value()==initial)
        result = None
        if scenario not in ('slow','late'):
            if ledger_action and scenario.endswith('-read'):
                base.expect(button).to_be_enabled()
                button.click()
                base.expect(host).to_have_attribute('aria-busy','false')
                self.assertEqual(state()[0],1)
                self.assertGreater(state()[1],before[1])
                base.expect(notice).to_contain_text('확인하지 못했습니다')
                if draft:
                    base.expect(draft).to_have_value(initial)
            mode('ok')
            if button.is_visible() and button.is_enabled():
                button.click()
                if ledger_action:
                    base.expect(host).to_have_attribute('aria-busy','false')
                else:
                    page.wait_for_timeout(180)
            result = state()
        if scenario=='late':
            result = [nav.evaluate('e=>[e.isConnected,e.value]') if nav else None,
                      page.locator('#deals-section').get_by_role('searchbox').input_value(),page.url.rsplit('#',1)[-1]]
        print('JOINT2',ctx.pages[0].viewport_size['width'],action,scenario,before,message,kept,result,flush=True)
        self.assertEqual(before[0],1)
        self.assertEqual(before[2],scenario in ('slow','late','drop','drop-read'))
        if scenario=='late':
            self.assertEqual(result,[[True,'다른 매물 메모'] if ledger_action else None,'다른 메뉴 글','deals'])
        elif scenario=='reject':
            self.assertTrue(kept)
            assert result is not None
            self.assertEqual((result[0],result[2]),(2,True))
        elif scenario not in ('slow','late') and action=='create':
            # A retry finishes on the same listing, whichever way the first answer was lost.
            assert result is not None
            self.assertEqual((result[0],result[2]),({'drop':1,'drop-read':3}.get(scenario,2),True))
            self.assertTrue(kept or scenario=='drop')
        elif scenario not in ('slow','late') and ledger_action:
            assert result is not None
            self.assertGreater(before[1],reads)
            self.assertEqual((result[0],result[2]),(1 if scenario.startswith('drop') else 2,True))
            if scenario.endswith('-read'):
                self.assertIn('확인하지 못했습니다',message)
                self.assertTrue(kept)
            elif scenario=='offline':
                self.assertIn('목록에 바꾼 내용이 없습니다',message)
                self.assertTrue(kept)
            else:
                self.assertNotIn('못했습니다',message)

    def test_buttons(self):
        for width in (390,1280):
            for action in os.environ.get('JOINT2_ACTIONS',','.join(LABELS)).split(','):
                for scenario in os.environ.get('JOINT2_MODES',','.join(MODES)).split(','):
                    with self.subTest(width=width,action=action,scenario=scenario), self.browser.new_context(viewport={'width':width,'height':900},service_workers='block') as ctx:
                        self.exercise(ctx,action,scenario)

    def test_new_listing_retry_updates_memo(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900},service_workers='block') as ctx:
                page,host = self.page(ctx,'new')
                host.get_by_text('받은 매물 기록하기',exact=True).click()
                form = host.locator('form').first
                for key,value in [('name','새 시험'),('neighborhood','시험동'),('source_office','시험 부동산'),('received_on','2026-12-01'),('sale_price','100'),('memo','처음 메모')]:
                    form.locator(f'[name={key}]').fill(value)
                save = form.get_by_role('button',name='저장',exact=True)
                notice = host.get_by_role('status')
                page.evaluate("Object.assign(joint,{mode:'drop',breakRead:true})")
                save.click()
                base.expect(notice).to_contain_text('확인하지 못했습니다')
                form.locator('[name=memo]').fill('고친 메모')
                page.evaluate("Object.assign(joint,{mode:'ok',breakRead:false,failRead:false})")
                save.click()
                base.expect(notice).to_contain_text('공동중개 매물을 저장했습니다')
                self.assertEqual(page.evaluate('[joint.calls,joint.rows.filter(r=>r.name==="새 시험").map(r=>r.memo)]'),[2,['고친 메모']])
