"""Real member-office controls in Chromium, with all requests intercepted."""
import json
import os
import re
import unittest
from urllib.parse import urlsplit
from pathlib import Path

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_admin_listing_paste_browser import BASE, expect

HTML = '''<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/css/admin-dashboard.css"><link rel="stylesheet" href="/css/admin-redesign.css">
<body class="admin-dashboard-shell"><nav></nav><main><section id="pf-offices-body"></section>
<section id="pf-member-queue-body"></section></main></body></html>'''
MOUNT = r'''async name => {
  const {mountMemberOffices} = await import('/js/adminMemberOffices.mjs');
  const off = 'pf-offices', queue = 'pf-member-queue';
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const stamp = () => new Date().toISOString();
  const offices = [1,2].map(n=>({id:id(n),office_name:`시험 사무소 ${n}`,registration_no:`TEST-${n}`,
    representative:'시험 대표',registered_phone:'02-000-0000',address:'시험 사무소 주소',registry_status:'영업',
    registry_checked_at:stamp(),updated_at:stamp(),status:n===1&&name==='매물 올리기 허용'?'suspended':'active',
    ...(n===1&&name==='처분 검토 기록'?{sanction_type:'시정명령',sanction_from:'2025-01-01'}:{})}));
  const listings = [1,2].map(n=>({listing_id:id(n+10),office_name:`시험 사무소 ${n}`,title:`시험 광고 ${n}`,
    status:n===1&&name==='다시 게시'?'paused':'active',open_reports:1,last_confirmed_at:stamp()}));
  const joins = [1,2].map(n=>({id:id(n+20),office_name:`시험 신청 ${n}`,revision:1,created_at:stamp(),
    status:n!==1?'new':name==='초대 보냈어요'?'checking':name==='연락처 지우기'?'invited':'new',role:'대표',admin_note:'기존 메모'}));
  if (name==='거절') {
    // An update can move a row to the following page; lookup must not assume a fixed offset.
    for (let n=30;n<55;n++) joins.push({...joins[1],id:id(n),office_name:`시험 신청 ${n}`});
  }
  const join = joins[0], events = [], audit = globalThis.audit = {mode:'ok',failRead:false,calls:[],reads:[],writes:0,done:0};
  const clone = data => ({data:structuredClone(data)});
  const drop = {error:{code:'',message:'Failed to fetch'}};
  const readers = {
    admin_list_offices:()=>offices,
    pf_admin_list_office_joins:({p_offset=0,p_finished_only})=>{
      let rows = joins.filter(r=>!r.forgotten_at&&(!p_finished_only||['declined','invited'].includes(r.status)));
      if (name==='거절' && join.revision>1) rows = rows.filter(r=>r!==join).concat(join);
      return rows.slice(p_offset,p_offset+25);
    },
    admin_member_listing_queue:()=>listings.filter(r=>r.status==='paused'||r.open_reports),
    admin_list_member_listing_events:({listing_id})=>events.filter(e=>e.listing_id===listing_id)
  };
  async function request(rpc,a) {
    if (readers[rpc]) {audit.reads.push(rpc);return audit.failRead && audit.calls.length ? drop : clone(readers[rpc](a));}
    audit.calls.push(rpc);
    const {mode} = audit;
    if (mode==='slow') await new Promise(done=>setTimeout(done,2000));
    audit.done++;
    if (mode==='error') return {error:{code:'22023',message:'fixture rejected'}};
    if (mode==='offline') return drop;
    const office = offices.find(r=>r.id===a.office_id), listing = listings.find(r=>r.listing_id===a.listing_id);
    let data = null;
    switch (rpc) {
      case 'admin_set_office_status': Object.assign(office,{status:a.new_status,updated_at:stamp()});break;
      case 'admin_review_office_sanction': Object.assign(office,{sanction_reviewed_at:stamp()});break;
      case 'admin_record_office_registry': Object.assign(office,{registry_status:a.registry_status,registry_source:a.source,
        sanction_type:a.sanction_type,sanction_from:a.sanction_from,sanction_to:a.sanction_to,registry_checked_at:stamp()});break;
      case 'admin_create_office':
        if (offices.some(r=>r.registration_no===a.payload.registration_no)) return {error:{code:'23505'}};
        offices.push({...a.payload,id:id(90),status:'invited',registry_status:'미확인'});data=id(90);break;
      case 'admin_issue_office_invite': data='a'.repeat(48);break;
      case 'pf_admin_update_office_join': case 'pf_admin_forget_office_join': {
        const row=joins.find(r=>r.id===a.p_id);
        if (row.revision!==a.p_revision) return {error:{code:'40001'}};
        row.revision++;
        if (a.p_status) Object.assign(row,{status:a.p_status,admin_note:a.p_note??row.admin_note});
        else row.forgotten_at=stamp();
        data=true;break;
      }
      default: {
        let action, source=a.source??'admin';
        switch (rpc) {
          case 'admin_resume_member_listing':
            if (listing.status!=='paused') return {error:{code:'22023'}};
            action='resume';Object.assign(listing,{status:'active',open_reports:0});break;
          case 'admin_pause_member_listing': action='pause';listing.status='paused';
            listing.notice_received_at=a.notice_received_at??listing.notice_received_at;break;
          case 'admin_close_member_listing':
            if (['unlisted','completed'].includes(listing.status)) return clone(null);
            action=a.new_status==='completed'?'complete':'unlist';Object.assign(listing,{status:a.new_status,open_reports:0});break;
          case 'admin_record_operator_visit': action='visit';listing.operator_visit=a.visit;break;
          default: throw new Error(`unexpected RPC: ${rpc}`);
        }
        events.push({id:events.length+1,listing_id:a.listing_id,action,source,reason:a.reason??null,snapshot:{listing:structuredClone(listing)}});
      }
    }
    audit.writes++;
    return mode==='drop' ? drop : clone(data);
  }
  const client = {rpc(rpc,a={}) {
    const answer=request(rpc,a);
    if (rpc!=='admin_list_member_listing_events') return answer;
    let after=0, last=false, size=Infinity;
    const chain={gt:(_key,v)=>{after=v;return chain;},order:()=>{last=true;return chain;},limit:n=>{size=n;return chain;},
      then(ok,no){return answer.then(result=>{
        if (result.error) return result;
        const list=result.data.filter(e=>e.id>after);
        return {data:(last?list.reverse():list).slice(0,size)};
      }).then(ok,no);}};
    return chain;
  }};
  const app = mountMemberOffices({client,requireAdmin:async()=>true});
  const nav = document.querySelector('nav');
  const show = (menu,options) => {
    for (const s of document.querySelectorAll('main section[id]')) if (s.id.endsWith('-body')) s.hidden=s.id!==`${menu}-body`;
    return app.activate(menu,options);
  };
  for (const [menu,title,options] of [[off,'사무소'],[queue,'중단 대기'],[off,'처리한 신청',{showJoins:true,showFinished:true}]]) {
    const b=document.createElement('button'); b.textContent=title;b.onclick=()=>show(menu,options);nav.append(b);
  }
  await show(['다시 게시','임시 중단','내리기','거래완료로 내리기','롯데부동산 현장방문 기록'].includes(name)?queue:off);
}'''

# label, card, disclosure (if any), draft, area
CASES = (
    ('잠시 멈추기', '시험 사무소 1', '잠시 멈추기', 'reason', 'offices'),
    ('매물 올리기 허용', '시험 사무소 1', '매물 올리기 허용', 'reason', 'offices'),
    ('탈퇴 처리', '시험 사무소 1', '탈퇴 처리', 'reason', 'offices'),
    ('등록 상태 기록', '시험 사무소 1', '등록 상태 기록', 'note', 'offices'),
    ('처분 검토 기록', '시험 사무소 1', '처분 검토 기록', 'reason', 'offices'),
    ('사무소 등록', '', '사무소 등록', 'office_name', 'offices'),
    ('초대 링크 만들기', '시험 사무소 1', '사람 초대', 'display_name', 'offices'),
    ('확인 시작', '시험 신청 1', '', 'join_note', 'offices'),
    ('거절', '시험 신청 1', '', 'join_note', 'offices'),
    ('초대 보냈어요', '시험 신청 1', '', 'join_note', 'offices'),
    ('연락처 지우기', '시험 신청 1', '', '', 'offices'),
    ('다시 게시', '시험 광고 1', '다시 게시', 'reason', 'member-queue'),
    ('임시 중단', '시험 광고 1', '임시 중단', 'reason', 'member-queue'),
    ('내리기', '시험 광고 1', '내리기', 'reason', 'member-queue'),
    ('거래완료로 내리기', '시험 광고 1', '거래완료로 내리기', 'reason', 'member-queue'),
    ('롯데부동산 현장방문 기록', '시험 광고 1', '방문 기록', 'scope', 'member-queue'),
)


def serve(route):
    url = route.request.url
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    path = urlsplit(url).path
    if path == '/members-fixture.html':
        return route.fulfill(content_type='text/html', body=HTML)
    if not path.startswith(('/js/', '/css/')) or path.startswith('/js/config/'):
        return route.abort()
    asset = (PUBLIC / path.lstrip('/')).resolve()
    mime = {'.mjs':'text/javascript', '.js':'text/javascript', '.css':'text/css'}
    if asset.is_relative_to(PUBLIC) and asset.suffix in mime and asset.is_file():
        return route.fulfill(path=asset, content_type=mime[asset.suffix])
    return route.abort()


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium is required')
class MemberSaveBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME,args=['--no-sandbox','--disable-dev-shm-usage'])
        cls.addClassCleanup(cls.browser.close)

    def exercise(self, page, case, scenario):
        name, card, summary, field, area = case
        if scenario=='late-warm':
            page.get_by_role('button',name='중단 대기',exact=True).click()
            expect(page.get_by_role('group',name='시험 광고 2',exact=True)).to_be_visible()
            page.get_by_role('button',name='사무소',exact=True).click()
        view = page.locator(f'#pf-{area}-body')
        card = view.get_by_role('group',name=card,exact=True) if card else view
        if summary:
            disclosure = card.locator('summary').get_by_text(summary,exact=True)
            disclosure.click()
            card = disclosure.locator('..')
        box = card.locator(f'[name={field}]') if field else None
        if field == 'office_name':
            for key,value in {'registration_no':'TEST-90','address':'시험 등록 주소','representative':'시험 대표','registered_phone':'02-000-0000'}.items():
                card.locator(f'[name={key}]').fill(value)
            for key in ('documents_checked','representative_checked'):
                card.locator(f'[name={key}]').check()
        if field == 'display_name':
            card.locator('[name=checked_source]').select_option('land_seoul')
            card.locator('[name=representative_confirmed]').check()
        if field == 'scope':
            day = card.locator('[name=visited_on]')
            day.fill(day.get_attribute('max'))
            card.locator('[name=visitor]').fill('시험 확인자')
        if name == '등록 상태 기록':
            card.locator('[name=registry_status]').select_option('휴업')
        if name == '임시 중단' and page.viewport_size['width']==1280 and scenario.startswith('drop'):
            card.locator('[name=source]').select_option('authority_notice')
            card.locator('[name=notice]').fill('2025-01-01T13:00')
        if box is not None:
            box.fill('시험 초안')
        save = card.get_by_role('button',name=name,exact=True)
        status = view.locator(':scope > [role=status]')
        mode = 'slow' if scenario=='double' or scenario.startswith('late') else {'rejected':'error'}.get(scenario,scenario.split('-')[0])
        page.evaluate('([mode,failRead])=>Object.assign(audit,{mode,failRead,reads:[]})',[mode,scenario.endswith('-read')])
        if scenario == 'double':
            save.dblclick(timeout=1500)
            if box is not None:
                page.keyboard.press('Enter')
        else:
            save.click()
        record = {}
        if scenario.startswith('late'):
            page.wait_for_function('audit.calls.length === 1')
            next_draft=None
            if scenario=='late-same':
                page.get_by_role('button',name='처리한 신청',exact=True).click()
                next_view=view
                ready=next_view.get_by_role('heading',name='연락처를 지울 이용 신청')
            else:
                other = area=='offices'
                page.get_by_role('button',name='중단 대기' if other else '사무소',exact=True).click()
                next_view=page.locator('#pf-member-queue-body' if other else '#pf-offices-body')
                target=next_view.get_by_role('group',name='시험 광고 2' if other else '시험 사무소 2',exact=True)
                ready=target
            try:
                expect(ready).to_be_visible(timeout=550)
                record['nextReady']=True
            except AssertionError:
                record['nextReady']=False
            if scenario!='late-same' and record['nextReady']:
                target=ready
                other=area=='offices'
                target.locator('summary').get_by_text('내리기' if other else '잠시 멈추기',exact=True).click(timeout=850)
                next_draft=target.locator('input[name=reason]:visible')
                next_draft.fill('다른 화면 초안')
            page.wait_for_function('audit.done >= 1')
            expect(ready).to_be_visible()
        else:
            page.wait_for_function('audit.done >= 1')
            expect(status).not_to_have_text('저장 중…',timeout=3300)
        details = lambda: page.evaluate('({calls:audit.calls.length,writes:audit.writes,reads:audit.reads.length})')
        record.update(details(), message=status.inner_text())
        if scenario.startswith('late'):
            record['nextKept']=next_draft is not None and next_draft.count()>0 and next_draft.input_value()=='다른 화면 초안'
            record['nextVisible']=next_view.is_visible()
            if scenario=='late-same':
                record['finished']=next_view.get_by_role('heading',name='연락처를 지울 이용 신청').is_visible()
                record['staleMessage']=bool(status.inner_text())
        if scenario in ('rejected','offline','drop','drop-read','offline-read'):
            record['kept']=box is None or (box.count()>0 and box.input_value()=='시험 초안')
            if scenario.endswith('-read') and save.is_visible():
                page.evaluate('audit.mode="ok"')
                save.click()
                expect(status).not_to_have_text('저장 중…')
                record['duringReadFailure']=details()['calls']
            page.evaluate('Object.assign(audit,{mode:"ok",failRead:false})')
            if save.is_visible() and save.is_enabled():
                save.click()
                expect(status).not_to_have_text('저장 중…')
            record['after']=details()
        return record

    def test_controls(self):
        baseline = os.environ.get('MEMBERS_BASELINE') == '1'
        for width in (390,1280):
            for case in CASES:
                name=case[0]
                if not re.search(os.environ.get('MEMBERS_CASE',''),name):
                    continue
                # Invitations have no read API returning the issued link.
                scenarios=['double','rejected','drop','offline','late']
                if name not in ('초대 링크 만들기',):
                    scenarios += ['drop-read','offline-read']
                if name=='확인 시작':
                    scenarios += ['late-same']
                if name=='잠시 멈추기':
                    scenarios += ['late-warm']
                for scenario in scenarios:
                    if os.environ.get('MEMBERS_SCENARIOS') and scenario not in os.environ['MEMBERS_SCENARIOS'].split(','):
                        continue
                    with self.subTest(width=width,action=name,scenario=scenario), self.browser.new_context(
                        viewport={'width':width,'height':900},is_mobile=width==390,has_touch=width==390,service_workers='block'
                    ) as ctx:
                        ctx.route('**/*',serve)
                        page=ctx.new_page()
                        page.set_default_timeout(2800)
                        page.on('dialog',lambda d:d.accept())
                        errors=[]
                        page.on('pageerror',lambda e:errors.append(str(e)))
                        page.goto(f'{BASE}/members-fixture.html')
                        page.evaluate(MOUNT,name)
                        result=self.exercise(page,case,scenario)
                        self.assertEqual(errors,[])
                        print('SAVE',json.dumps([width,name,scenario,result],ensure_ascii=False),flush=True)
                        if not baseline:
                            self.verify(name,scenario,result)

    def verify(self,name,scenario,result):
        self.assertEqual(result['calls'],1)
        if scenario=='double':
            self.assertEqual(result['writes'],1)
            self.assertTrue(result['message'])
        elif scenario in ('late','late-warm'):
            self.assertTrue(result['nextReady'] and result['nextVisible'] and result['nextKept'])
        elif scenario=='late-same':
            self.assertTrue(result['nextReady'] and result['finished'])
            self.assertFalse(result['staleMessage'])
        elif scenario in ('rejected','offline','offline-read'):
            self.assertTrue(result['kept'])
            self.assertEqual(result['writes'],0)
            self.assertEqual(result['after']['writes'],1)
            self.assertEqual(result['after']['calls'],2)
            if scenario=='offline-read' and name!='등록 상태 기록':
                self.assertEqual(result['duringReadFailure'],1)
        elif scenario in ('drop','drop-read') and name not in ('초대 링크 만들기','등록 상태 기록'):
            self.assertEqual(result['after']['writes'],1)
            self.assertEqual(result['after']['calls'],1)
            reads=result['after']['reads']
            self.assertGreater(reads,0)
            if scenario=='drop-read':
                self.assertTrue(result['kept'])
                self.assertEqual(result['duringReadFailure'],1)
                self.assertIn('목록을 읽지 못했습니다', result['message'])
            else:
                self.assertNotIn('못했습니다',result['message'])
                self.assertTrue(result['message'])
        elif scenario in ('drop','drop-read'):
            self.assertTrue(result['kept'])
            self.assertIn('못했습니다', result['message'])
            self.assertIn('다시 누르면', result['message'])
