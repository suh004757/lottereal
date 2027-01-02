"""Admin saves in Chromium. The fixture commits before returning a lost response."""
import os
import re
import unittest
from pathlib import Path
from typing import Any

from tests import test_admin_help_browser as harness

FIXTURE = r'''
export const admin = {id:'10000000-0000-4000-8000-000000000001',app_metadata:{role:'admin'}};
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const created_at = '2026-12-30T02:00:00Z', phone = '010-0000-0000';
const day = new Date(Date.now()+86400000).toISOString().slice(0,10);
const entries = [10,11].map(n=>({id:id(n),created_at,phone,name:`시험 손님 ${n}`,listing_title:`시험 문의 ${n}`,message:`시험 본문 ${n}`,status:'unread'}));
const seeks = [{id:id(20),created_at,phone,status:'new',places:['잠실동'],transaction_type:'전세',budget_manwon:50000,needs:[],publication_consent_version:'fixture'}];
const owners = [30,31].map(n=>({id:id(n),created_at,status:'new',source:'platform-request',district:'잠실동',address_text:`잠실동 시험 ${n}`,transaction_type:'전세',property_type:'아파트',deposit_manwon:40000,owner_phone:phone}));
const opinions = [40,41].map(n=>({id:id(n),created_at,status:'unread',content:`시험 의견 ${n}`}));
const visits = [50,51,52].map((n,i)=>({id:id(n),listing_number:`시험${n}`,phone,status:i===2?'confirmed':'new',revision:1,dong:'잠실동',transaction_type:'전세',amount:40000,preferred_days:[day],preferred_times:['morning'],agreed_day:day,agreed_time:'morning',can_forget:i===1}));
const notes=[], thread=[], checkpoints=[], intros=[];
const audit = window.audit = {calls:[],done:0,mode:'ok',watch:'',notes,thread,entries,seeks,owners,opinions,visits,checkpoints,intros};
const token = 'a'.repeat(64);
const requestLinks = new Set(owners.map(r=>r.id).concat(seeks.map(r=>r.id)));
const inquiryLinks = [];
function drop(){return {error:{code:'',message:'Failed to fetch'}};}
async function write(name,args,apply){
  audit.calls.push([name,args]);
  const mode = audit.watch===name ? audit.mode : 'ok';
  if (['slow','late'].includes(mode)) await new Promise(done=>setTimeout(done,2000));
  if (mode==='offline') {audit.done++;return drop();}
  const data = mode==='error' ? {error:{code:'XX000',message:'fixture rejected'}} : {data:structuredClone(apply())};
  audit.done++;
  return mode==='drop' ? drop() : data;
}
function query(rows,canFail){
  let data=rows, single=false, insert;
  const q={select:()=>q,order:()=>q,or:()=>q,not:()=>q,in:()=>q,is:()=>q,limit:()=>q,gte:()=>q,neq:()=>q,
    range:(a,b)=>{data=data.slice(a,b+1);return q;},eq:(key,v)=>{data=data.filter(r=>r[key]===v);return q;},
    maybeSingle:()=>{single=true;return q;},single:()=>{single=true;return q;},insert:values=>{insert=values;return q;},
    then(ok,no){return (insert ? write('note',insert,()=>{const row={...insert[0],id:id(200+notes.length),created_at};notes.push(row);return row;}) : canFail&&audit.failRead ? Promise.resolve(drop()) : Promise.resolve({data:structuredClone(single?data[0]??null:data),count:data.length})).then(ok,no);}};
  return q;
}
const by = (rows,key) => rows.find(r=>r.id===key);
const subset = (rows,key) => rows.filter(r=>!key||r.id===key);
const forget = (rows,key) => {const i=rows.findIndex(r=>r.id===key);if(i<0)return false;rows.splice(i,1);return true;};
const answer = (name,a) => {
  switch(name){
    case 'pf_admin_inquiry_answer': thread.push({id:id(300+thread.length),inquiry_id:a.p_id,sender:'office',signed_as:a.p_signed_as,body:a.p_body,created_at});by(entries,a.p_id).status='read';return thread.filter(r=>r.inquiry_id===a.p_id);
    case 'pf_admin_inquiry_link': inquiryLinks.push(a.p_id);audit.inquiryLinks=inquiryLinks.length;return {token};
    case 'pf_admin_inquiry_delete': return forget(entries,a.p_id);
    case 'admin_set_inquiry_status': return Object.assign(by(entries,a.p_inquiry_id),{status:a.p_status});
    case 'pf_admin_update_seek': {const r=by(seeks,a.p_id);if(a.p_action==='publish')r.approved_at=created_at;else if(a.p_action==='remove')r.removed_at=created_at;else r.status=a.p_action;return true;}
    case 'admin_set_listing_request_status': Object.assign(by(owners,a.request_id),{status:a.new_status,reject_reason:a.reason});return true;
    case 'pf_admin_request_checkpoint_save': {const row={kind:a.p_kind,id:a.p_id,result:a.p_result,next_on:a.p_next_on};forget(checkpoints,a.p_id);checkpoints.push(row);return true;}
    case 'pf_admin_request_status_issue': audit.issued=(audit.issued??0)+1;requestLinks.add(a.p_id);return {token};
    case 'pf_admin_request_status_cancel': audit.cancelled=requestLinks.delete(a.p_id);return audit.cancelled;
    case 'pf_admin_set_feedback_status': by(opinions,a.p_id).status=a.p_status;return true;
    case 'pf_admin_update_visit': {const r=by(visits,a.p_id);if(r.revision!==a.p_revision)throw new Error('fixture stale revision');Object.assign(r,{status:a.p_day?'confirmed':r.status==='confirmed'?'cancelled':'declined',agreed_day:a.p_day,agreed_time:a.p_time,reason:a.p_reason,revision:r.revision+1});return true;}
    case 'pf_admin_forget_visit': return forget(visits,a.p_id);
    case 'pf_admin_match_intro_action': {
      const row=intros.find(r=>r.seek_id===a.p_seek_id&&r.target_id===a.p_target_id);
      if((row?.revision??0)!==a.p_revision)throw new Error('fixture stale revision');
      const next=row??{seek_id:a.p_seek_id,target_id:a.p_target_id,source:a.p_source,price_key:a.p_price_key,revision:0};
      if(!row)intros.push(next);
      next.revision++; next.decided_at=new Date().toISOString();
      if(['introduce','skip','later'].includes(a.p_action))next.decision=a.p_action;
      else if(a.p_action==='confirm_owner')next.owner_confirmed_at=created_at;
      else next.outcome=a.p_action;
      return next;
    }
  }
};
const writes = new Set(['pf_admin_inquiry_answer','pf_admin_inquiry_link','pf_admin_inquiry_delete','admin_set_inquiry_status','pf_admin_update_seek','admin_set_listing_request_status','pf_admin_request_checkpoint_save','pf_admin_request_status_issue','pf_admin_request_status_cancel','pf_admin_set_feedback_status','pf_admin_update_visit','pf_admin_forget_visit','pf_admin_match_intro_action']);
const auth = {getUser:async()=>({data:{user:admin}}),getSession:async()=>({data:{session:{user:admin}}}),refreshSession:async()=>({data:{session:{user:admin}}})};
const client = {auth,from(name){return query(name==='inquiries'?entries:name==='inquiry_comments'?notes:[],name==='inquiry_comments');},rpc(name,a={}){
  if(name==='pf_admin_inquiry_thread'&&audit.failRead)return drop();
  if(writes.has(name))return write(name,a,()=>answer(name,a));
  switch(name){
    case 'pf_request_status_enabled': case 'pf_admin_m1_ready': return {data:true};
    case 'pf_admin_inquiry_thread': return {data:structuredClone(thread.filter(r=>r.inquiry_id===a.p_id))};
    case 'pf_admin_list_seeks': return query(subset(seeks,a.p_id).slice(a.p_offset,a.p_offset+50));
    case 'admin_list_listing_requests': return query(owners.filter(r=>!a.status_filter||a.status_filter===r.status));
    case 'pf_admin_list_feedback': return {data:structuredClone(subset(opinions,a.p_id))};
    case 'pf_admin_request_checkpoint_queue': return {data:structuredClone(checkpoints)};
    case 'pf_admin_list_visits': return {data:structuredClone(visits)};
    case 'pf_admin_match_intro_page': return audit.failIntros ? {error:{code:'XX000',message:'fixture rejected'}} :
      {data:structuredClone(a.p_kind==='states'?intros:owners.slice(0,1))};
    default: return query([]);
  }
}};
export const getSupabaseClient = () => client;
export const resetSupabaseClient = () => {};
export const getCurrentSessionUser = async () => admin;
export const refreshAdminSession = async () => ({user:admin});
export const signOutAdmin = async () => {};
'''


def detail(route, number):
    return f'{route}/10000000-0000-4000-8000-{number:012d}'


INQUIRY = detail('site-inquiries', 10)
SEEK = detail('seek-requests', 20)
OWNER = detail('listing-requests', 30)
OPINION = detail('site-feedback', 40)

# label, route, clicked control, write name, optional setup sequence
CASES = (
    ('답', INQUIRY, '답 남기기', 'pf_admin_inquiry_answer', 'answer'),
    ('메모', INQUIRY, '메모 남기기', 'note', 'note'),
    ('문의 확인함', INQUIRY, '확인함으로 바꾸기', 'admin_set_inquiry_status', ''),
    ('문의 새 문의', INQUIRY, '새 문의로 바꾸기', 'admin_set_inquiry_status', 'read'),
    ('문의 지우기', INQUIRY, '문의 지우기', 'pf_admin_inquiry_delete', ''),
    ('묶음 확인함', 'site-inquiries', '확인함으로 바꾸기', 'admin_set_inquiry_status', 'bulk'),
    ('묶음 새 문의', 'site-inquiries', '새 문의로 바꾸기', 'admin_set_inquiry_status', 'bulk-read'),
    ('문자 링크', INQUIRY, '답했다고 문자로 알리기', 'pf_admin_inquiry_link', 'answered'),
    ('집 구함 연락', SEEK, '', 'pf_admin_update_seek', 'contacted'),
    ('집 구함 끝남', SEEK, '', 'pf_admin_update_seek', 'done'),
    ('집 구함 찾는 중', SEEK, '', 'pf_admin_update_seek', 'searching'),
    ('집 구함 새 요청', SEEK, '', 'pf_admin_update_seek', 'new'),
    ('집 구함 올리기', SEEK, '사이트에 올리기', 'pf_admin_update_seek', ''),
    ('집 구함 올리지 않기', SEEK, '올리지 않기', 'pf_admin_update_seek', ''),
    ('집 구함 내리기', SEEK, '내리기', 'pf_admin_update_seek', 'published'),
    ('집 구함 결과', SEEK, '확인 결과 저장', 'pf_admin_request_checkpoint_save', 'checkpoint-seek'),
    ('집 구함 링크 만들기', SEEK, '진행 상황 링크 만들기', 'pf_admin_request_status_issue', 'link'),
    ('집 구함 링크 취소', SEEK, '진행 상황 링크 취소', 'pf_admin_request_status_cancel', 'link'),
    ('집 내놓기 확인', OWNER, '확인 시작', 'admin_set_listing_request_status', ''),
    ('집 내놓기 닫기', OWNER, '요청 닫기', 'admin_set_listing_request_status', 'reason'),
    ('집 내놓기 결과', OWNER, '확인 결과 저장', 'pf_admin_request_checkpoint_save', 'checkpoint-owner'),
    ('집 내놓기 링크 만들기', OWNER, '진행 상황 링크 만들기', 'pf_admin_request_status_issue', 'link'),
    ('집 내놓기 링크 취소', OWNER, '진행 상황 링크 취소', 'pf_admin_request_status_cancel', 'link'),
    ('의견 읽음', OPINION, '읽음으로 표시', 'pf_admin_set_feedback_status', ''),
    ('의견 처리', OPINION, '처리함으로 표시', 'pf_admin_set_feedback_status', ''),
    ('집 보기 시간', 'site-inquiries', '오전', 'pf_admin_update_visit', 'visit-50'),
    ('집 보기 전화번호 지우기', 'site-inquiries', '지우기', 'pf_admin_forget_visit', 'visit-51'),
    *((f'집 보기 {how} {why}', 'site-inquiries', why, 'pf_admin_update_visit', f'visit-{n}')
      for n, how in [(50, '거절'), (52, '취소')] for why in ['이미 거래됐어요', '그 날짜가 안 돼요', '집주인 확인이 필요해요']),
    *((f'소개 {name}', 'match-intros', name, 'pf_admin_match_intro_action', f'intro-{stage}')
      for name, stage in [('소개하기',''), ('이번엔 안 함',''), ('나중에',''), ('확인하고 문구 열기','owner'),
                          ('소개함','ready'), ('안 맞음','reason'), ('집 보러 감','introduced'), ('계약','introduced')]),
)


# One button per way of saving runs by default. PEOPLE_CASE='' PEOPLE_WIDTHS=390,1280 runs every button.
USUAL = '^(답|메모|문의 확인함|문의 지우기|묶음 확인함|집 구함 연락|집 구함 결과|집 내놓기 링크 만들기|의견 읽음|집 보기 시간|소개 소개하기)$'


@unittest.skipUnless(harness.sync_playwright and Path(harness.CHROME).is_file(), 'Chromium required')
class PeopleSaves(unittest.TestCase):
    browser: Any
    base: str

    @classmethod
    def setUpClass(cls):
        harness.AdminHelpBrowserTests.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        harness.AdminHelpBrowserTests.tearDownClass.__func__(cls)

    def open(self, width, route, setup):
        ctx = self.browser.new_context(viewport={'width': width, 'height': 900}, is_mobile=width==390, has_touch=width==390)
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(self.base+'/') else r.abort())
        for file in ('config/supabaseConfig.js', 'services/authService.js'):
            ctx.route(f'**/js/{file}*', lambda r: r.fulfill(content_type='text/javascript', body=FIXTURE if 'supabaseConfig' in r.request.url else "export * from '../config/supabaseConfig.js';"))
        ctx.route('**/js/config/appConfig.js*', lambda r: r.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};"))
        ctx.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = ctx.new_page()
        page.set_default_timeout(3500)
        page.on('dialog', lambda d: d.accept())
        try:
            page.goto(f'{self.base}/admin/dashboard.html#all', wait_until='domcontentloaded')
            page.wait_for_function('() => Boolean(window.audit)')
            if setup in ('read','bulk-read'):
                page.evaluate('audit.entries[0].status="read"')
            if setup=='new':
                page.evaluate('audit.seeks[0].status="contacted"')
            if setup=='intro-retry':
                page.evaluate('audit.failIntros=true')
            page.evaluate('route=>location.hash=route', route)
            return page
        except Exception:
            ctx.close()
            raise

    def prepare(self, page, route, label, setup):
        button = lambda name: page.get_by_role('button',name=name,exact=True).filter(visible=True).first
        draft = None
        if setup.startswith('bulk'):
            page.get_by_role('checkbox',name='시험 문의 10 고르기').check()
        if setup in ('answer', 'answered'):
            page.get_by_label('손님에게 답하기').fill('가짜 답')
            draft = page.get_by_label('직책과 이름')
            draft.fill('시험 중개사')
            if setup == 'answered':
                button('답 남기기').click()
        if setup == 'note':
            draft = page.get_by_role('textbox',name='새 메모')
            draft.fill('가짜 메모')
        if setup == 'reason':
            draft = page.get_by_label('닫는 이유')
            draft.fill('가짜 이유')
        if setup.startswith('checkpoint'):
            page.get_by_text('확인 결과 남기기',exact=True).click()
            page.locator('.admin-checkpoint select[name=result]:visible').select_option(index=1)
            draft = page.get_by_label('다음 확인일')
            draft.fill(draft.get_attribute('min'))
        if setup == 'link':
            page.get_by_text('더보기',exact=True).filter(visible=True).first.click()
        if setup == 'published':
            button('사이트에 올리기').click()

        if setup.startswith('visit-'):
            n = setup.split('-')[1]
            card = page.locator('.admin-visit').filter(has=page.get_by_role('heading',name=re.compile(f'시험{n}')))
            if n=='51':
                card.get_by_role('button',name='전화번호 지우기').click()
            elif label!='오전':
                card.get_by_role('button',name='약속 취소하기' if n=='52' else '어려워요',exact=True).click()
            return card.get_by_role('button',name=label,exact=True), draft
        if setup.startswith('intro-') and setup!='intro-':
            button('소개하기').click()
            page.get_by_role('checkbox',name='집주인에게 소개해도 된다고 확인했어요').check()
            if setup!='intro-owner':
                button('확인하고 문구 열기').click()
            if setup=='intro-introduced':
                button('소개함').click()
            if setup=='intro-reason':
                draft=page.get_by_label('안 맞는 이유')
                draft.select_option('price')
        return (button(label) if label else page.get_by_label('진행 상태')), draft

    def exercise(self, width, case, mode):
        name, route, label, rpc, setup = case
        page = self.open(width, route, setup)
        try:
            control,draft = self.prepare(page,route,label,setup)
            control.wait_for()
            handle = control.element_handle()
            draft_value = draft.input_value() if draft else None
            if mode=='slow':
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),width)
            dimensions = [round(handle.bounding_box()['height']), draft.evaluate('el=>getComputedStyle(el).fontSize') if draft else None]
            page.evaluate('([watch,mode])=>Object.assign(audit,{watch,mode,calls:[],done:0})',[rpc,mode])
            def fire():
                if not label:
                    control.select_option(setup)
                else:
                    control.click()
            fire()
            if mode=='slow':
                if draft is not None and setup in ('answer','note','reason','checkpoint-seek','checkpoint-owner'):
                    draft.press('Enter')
                if not label:
                    handle.evaluate('(e,v)=>{if(!e.disabled){e.value=v;e.dispatchEvent(new Event("change",{bubbles:true}));}}',setup)
                else:
                    handle.evaluate('e=>e.click()')
            next_route = detail(route.split('/')[0], int(route[-2:])+1) if route in (INQUIRY,OWNER,OPINION) else 'all'
            next_detail = None
            if mode=='late':
                if next_route=='all':
                    page.evaluate('location.hash="all"')
                    page.locator('#all-section:visible').wait_for()
                else:
                    # Actual dashboard history route; record identity, not just the hash.
                    page.evaluate('route=>location.hash=route',next_route)
                    page.get_by_text({'site-inquiries':'시험 문의 11','site-feedback':'시험 의견 41','listing-requests':'잠실동 시험 31'}[route.split('/')[0]],exact=True).filter(visible=True).first.wait_for()
                    if route==INQUIRY:
                        page.get_by_label('손님에게 답하기').fill('다른 글에 적은 초안')
                    elif route==OWNER:
                        page.get_by_label('닫는 이유').fill('다른 요청에 적은 이유')
                    next_detail = page.get_by_role('heading',name=re.compile(' 상세$')).filter(visible=True).element_handle()
            page.wait_for_function('() => audit.done>=1')
            # Let both the post-save read and queued DOM updates settle.
            page.wait_for_timeout(220)
            status = page.locator('[role=status]:visible').all_inner_texts()
            count = self.count(page,rpc)
            if mode=='slow':
                self.assertEqual(count,1)
            extra = None
            if mode=='error':
                kept = draft is None or draft.input_value()==draft_value
                page.evaluate('audit.mode="ok"')
                fire()
                page.wait_for_function('() => audit.done>=2')
                extra = [kept,self.count(page,rpc)-count]
                self.assertEqual(extra,[True,1])
            if mode=='drop' and setup in ('answer','note'):
                page.evaluate('audit.mode="ok"')
                if control.is_visible() and control.is_enabled():
                    fire()
                    page.wait_for_timeout(220)
                extra = page.evaluate('[audit.thread.length,audit.notes.length]')
                self.assertEqual(extra,[1,0] if setup=='answer' else [0,1])
                self.assertTrue(any(('답을 남겼습니다' if setup=='answer' else '메모를 저장했습니다') in text for text in status),status)
            if mode=='drop' and setup in ('link','answered'):
                field, value = {'pf_admin_request_status_issue':('issued',1),
                                'pf_admin_request_status_cancel':('cancelled',True),
                                'pf_admin_inquiry_link':('inquiryLinks',1)}[rpc]
                self.assertEqual(page.evaluate('field=>audit[field]',field),value)
            if mode=='late':
                extra = [page.url.rsplit('#',1)[-1], None]
                self.assertEqual(extra[0],next_route)
                if next_detail is not None:
                    self.assertTrue(next_detail.evaluate('e=>e.isConnected'))
                if route in (INQUIRY,OWNER):
                    extra[1] = page.get_by_label('손님에게 답하기' if route==INQUIRY else '닫는 이유').input_value()
                    self.assertEqual(extra[1],'다른 글에 적은 초안' if route==INQUIRY else '다른 요청에 적은 이유')
            print('SAVE',width,name,mode,count,extra,dimensions,[s for s in status if s.strip()],flush=True)
        finally:
            page.context.close()

    @staticmethod
    def count(page,rpc):
        return page.evaluate('rpc=>audit.calls.filter(([n])=>n===rpc).length',rpc)

    def test_a_cut_line_never_doubles_or_blocks_what_was_written(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            for name, setup, field, text in (('답 남기기','answer','손님에게 답하기','답'),('메모 남기기','note','새 메모','메모')):
                with self.subTest(width=width,setup=setup):
                    page = self.open(width,INQUIRY,setup)
                    try:
                        control,_ = self.prepare(page,INQUIRY,name,setup)
                        box = page.get_by_role('textbox',name=field)
                        draft = box.input_value()
                        rpc = 'pf_admin_inquiry_answer' if setup=='answer' else 'note'
                        saved = lambda: page.evaluate('k=>audit[k].length','thread' if setup=='answer' else 'notes')
                        see = lambda words: expect(page.get_by_role('status').filter(has_text=words,visible=True)).to_have_count(1)
                        mode = lambda value,fail=False: page.evaluate('([watch,mode,failRead])=>Object.assign(audit,{watch,mode,failRead})',[rpc,value,fail])
                        # Never arrived, and the list says so: the words stay and can be saved.
                        mode('offline')
                        control.click()
                        see(f'{text}{"을" if text=="답" else "를"} 저장하지 못했습니다')
                        expect(box).to_have_value(draft)
                        self.assertEqual(saved(),0)
                        # Saved, but neither the answer nor the list came back.
                        mode('drop',True)
                        control.click()
                        see('저장됐는지 확인하지 못했습니다')
                        expect(box).to_have_value(draft)
                        mode('ok',True)
                        control.click()
                        see('저장됐는지 확인하지 못했습니다')
                        mode('ok')
                        control.click()
                        expect(box).to_have_value('')
                        self.assertEqual(saved(),1)
                        # The same words on purpose, later, are a new entry.
                        box.fill(draft)
                        control.click()
                        expect(box).to_have_value('')
                        self.assertEqual(saved(),2)
                        # Never arrived and the list failed too: still not blocked.
                        box.fill('끊긴 뒤 다시 보낸 글')
                        mode('offline',True)
                        control.click()
                        see('저장됐는지 확인하지 못했습니다')
                        mode('ok')
                        control.click()
                        expect(box).to_have_value('')
                        self.assertEqual(saved(),3)
                    finally:
                        page.context.close()

    def test_wait_error_lost_and_navigation(self):
        pattern = os.environ.get('PEOPLE_CASE', USUAL)
        modes = os.environ.get('PEOPLE_MODES','slow,error,drop,late').split(',')
        widths = map(int,os.environ.get('PEOPLE_WIDTHS','390').split(','))
        for width in widths:
            for case in CASES:
                if not re.search(pattern,case[0]):
                    continue
                for mode in modes:
                    with self.subTest(width=width,action=case[0],mode=mode):
                        self.exercise(width,case,mode)

    def test_pending_list_search_size_reload_and_intro_retry(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            for route, section, term in [('site-inquiries','inquiries','시험 문의 11'),
                                         ('listing-requests','pf-requests','잠실동 시험 31'),
                                         ('site-feedback','site-feedback','시험 의견 41')]:
                with self.subTest(width=width,route=route):
                    page=self.open(width,route,'')
                    try:
                        board=page.locator(f'#{section}-section .admin-board')
                        board.get_by_role('searchbox').fill(term)
                        board.get_by_role('button',name='검색',exact=True).click()
                        rows=board.locator('tbody tr')
                        expect(rows).to_have_count(1)
                        large=board.get_by_role('button',name='글자 크게')
                        old=board.evaluate('e=>getComputedStyle(e).fontSize')
                        large.click()
                        expect(large).to_have_attribute('aria-pressed','true')
                        self.assertNotEqual(board.evaluate('e=>getComputedStyle(e).fontSize'),old)
                        board.get_by_role('button',name='다시 불러오기',exact=True).click()
                        expect(rows).to_have_count(1)
                        expect(board.get_by_role('searchbox')).to_have_value(term)
                        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                        print('LIST',width,route,'검색·글자 크게·다시 불러오기',flush=True)
                    finally:
                        page.context.close()
            page=self.open(width,'match-intros','intro-retry')
            try:
                retry=page.get_by_role('button',name='다시 확인',exact=True)
                expect(retry).to_be_visible()
                page.evaluate('audit.failIntros=false')
                retry.click()
                expect(page.get_by_role('button',name='소개하기',exact=True)).to_be_visible()
                print('LIST',width,'match-intros','다시 확인',flush=True)
            finally:
                page.context.close()
