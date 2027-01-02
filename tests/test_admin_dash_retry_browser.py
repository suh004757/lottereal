"""Real Chromium, local pages only. All database traffic goes to an invented client."""
import unittest
from pathlib import Path
from tests import test_admin_help_browser as harness

FIXTURE = r'''
export const admin = {id:'10000000-0000-4000-8000-000000000001',app_metadata:{role:'admin'}};
const id = i => `10000000-0000-4000-8000-00000000000${i}`;
const day = '2026-12-30T02:00:00Z';
const month = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Seoul'}).slice(0,7)+'-01';
const long = '가나다라마바사아자차카타파하'.repeat(4);
const seeks = [4,5].map(i=>({id:id(i),status:'new',transaction_type:'전세',places:['잠실동'],budget_manwon:50000,rooms:'',move_in:'',needs:[]}));
const state = window.audit = {calls:[],fail:[],delay:[]};
async function result(name,args,value) {
  state.calls.push([name,args]);
  if(state.delay.includes(name)) await new Promise(r=>setTimeout(r,2000));
  return state.fail.includes(name) ? {error:{code:'XX000',message:'fixture'}} : {data:structuredClone(value),count:Array.isArray(value)?value.length:0};
}
function query(name, rows) {
  return new Proxy({}, {get(_,key){
    if(key==='then') return (resolve,reject)=>result(name,{},rows).then(resolve,reject);
    if(key==='eq') return (k,v)=>query(name,rows.filter(row=>row[k]===v));
    if(key==='maybeSingle'||key==='single') return ()=>result(name,{},rows[0]??null);
    return ()=>query(name,rows);
  }});
}
const offices = [2,3].map(i=>({id:id(i),office_name:i===2?long:'예시 중개사무소',registration_no:`11710-2026-0000${i}`,address:i===2?'예시동 10':'',representative:'예시 대표',registered_phone:'02-000-0000',status:'active',registry_status:'영업',registry_checked_at:day}));
const argsData = {
  pf_admin_m1_ready:true,pf_h1_fields_ready:true,pf_admin_visit_today:[2,1,2],pf_admin_site_marks:1,pf_admin_feedback_unread_count:2,
  admin_list_offices:offices,admin_list_listing_requests:[],pf_admin_match_intro_page:[],pf_admin_list_seeks:[],
  admin_alert_list:[{label:'staff1',name:long,status:'active',connected_at:day},{label:'staff2',name:'',status:'disconnected'}],
  pf_phone_admin_status:[{label:'staff1',enabled:true,active_count:1},{label:'staff2',enabled:true,active_count:0}],
  admin_set_channel_monthly:true,admin_record_office_registry:true,admin_create_office:true,
};
const auth = {getUser:async()=>({data:{user:admin}}),getSession:async()=>({data:{session:{user:admin}}}),refreshSession:async()=>({data:{session:{user:admin}}})};
const client = {auth,from(name){return query(name, name==='pf_members'?[2,3].map(i=>({user_id:id(i),deletion_requested_at:i===2?day:'2026-12-31T02:00:00Z'})):name==='pf_channel_monthly'?[{month,channel:'zigbang',ad_spend_krw:30000,contracts:1,note:''},{month,channel:'dabang',ad_spend_krw:20000,contracts:0,note:long}]:[]);},rpc(name,args){
  if(name==='pf_admin_list_seeks') return query(name,seeks);
  if(name==='admin_list_property_listings') return query(name,[]);
  if(name==='pf_admin_match_intro_page' && args.p_kind==='requests') return result(name,args,[6,7].map(i=>({id:id(i),status:'new',transaction_type:'전세',address_text:'잠실동',district:'잠실동',price_manwon:40000,property_type:'아파트'})));
  if(name==='pf_admin_list_office_joins') return result(name,args,args?.p_count_only?2:[2,3].map(i=>({id:id(i),revision:1,office_name:i===2?long:'예시 사무소',registration_no:'11710-2026-00000',status:args?.p_finished_only?'closed':'new',created_at:day,applicant_name:'예시 신청',role:'대표',phone:'02-000-0000',message:i===2?long:''})));
  if(name==='pf_admin_site_counts') return result(name,args,{events:{visit:{current:args.p_days+123,previous:2}},sources:{},requests:{},seek_sources:{},goal:{},listings:[{listing_id:id(2),listing_number:'시험1',current:4,previous:1},{listing_id:id(3),listing_number:'',current:2,previous:0}]});
  return result(name,args,argsData[name]??[]);
}};
export const getSupabaseClient = () => client;
export const resetSupabaseClient = () => {};
export const getCurrentSessionUser = async () => admin;
export const refreshAdminSession = async () => ({user:admin});
export const signOutAdmin = async () => {};
'''

@unittest.skipUnless(harness.sync_playwright and Path(harness.CHROME).is_file(), 'Chromium required')
class AdminDashRetryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        harness.AdminHelpBrowserTests.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()

    def open(self, width, path):
        ctx = self.browser.new_context(viewport={'width':width,'height':900}, is_mobile=width==390, has_touch=width==390)
        self.addCleanup(ctx.close)
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(self.base + '/') else r.abort())
        for file in ('config/supabaseConfig.js','services/authService.js'):
            ctx.route(f'**/js/{file}*',lambda r:r.fulfill(content_type='text/javascript',body=FIXTURE if 'supabaseConfig' in r.request.url else "export * from '../config/supabaseConfig.js';"))
        ctx.route('**/js/config/appConfig.js*',lambda r:r.fulfill(content_type='text/javascript',body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};"))
        ctx.route('**/functions/v1/telegram-bot*',lambda r:r.fulfill(status=503))
        ctx.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = ctx.new_page()
        page.set_default_timeout(4000)
        page.on('dialog',lambda d:d.dismiss())
        page.goto(f'{self.base}/admin/{path}')
        page.wait_for_function('window.audit')
        return page

    def count(self,page,name):
        return page.evaluate('name=>audit.calls.filter(c=>c[0]===name).length',name)

    def test_today_retry(self):
        from playwright.sync_api import expect
        cases = [('집 보기','pf_admin_visit_today','새 요청 2건, 오늘 약속 1건','#seek-requests'),('맞는 매물이 있는 손님','pf_admin_match_intro_page','2건','#match-intros'),('읽지 않은 사이트 의견','pf_admin_feedback_unread_count','2건','#site-feedback'),('함께하고 싶다는 사무소','pf_admin_list_office_joins','2곳','#office-joins'),('신청 끝난 사무소 연락처 지우기','pf_admin_list_office_joins','2건','#office-joins-forget'),('어제 방문자 구분값 지우기','pf_admin_site_marks','1건','#pf-metrics')]
        for width in (390,1280):
            page = self.open(width,'dashboard.html#all')
            for label,name,text,href in cases:
                with self.subTest(width=width,label=label):
                    page.evaluate("name=>audit.fail=[name]",name)
                    page.locator('a[href="#dashboard"]:visible').first.click()
                    if '지우기' in label or label=='집 보기':
                        summary=page.locator('[data-admin-today-tidy] summary')
                        expect(summary).to_be_visible()
                        if not summary.evaluate('n=>n.parentElement.open'): summary.click()
                    retry=page.get_by_role('button',name=label+' 다시 시도',exact=True,include_hidden=True)
                    expect(retry).to_be_visible()
                    if label=='집 보기':
                        expect(page.get_by_role('button',name='전화번호를 지울지 확인할 집 보기 요청 다시 시도')).to_be_visible()
                    row=retry.locator('..'); expect(row).to_contain_text('불러오지 못함')
                    url=page.url; before=self.count(page,name)
                    page.evaluate('audit.fail=[]')
                    retry.click()
                    expect(retry).to_be_hidden()
                    if text:
                        expect(row).to_contain_text(text)
                        expect(row.get_by_role('link')).to_have_attribute('href',href)
                    else:
                        expect(row).to_be_hidden()
                    self.assertEqual(page.url,url)
                    self.assertGreater(self.count(page,name),before)
                    print(width,label,'회복',self.count(page,name)-before,flush=True)
                    page.locator(f'a[href="#{"all" if width==390 else "people"}"]:visible').first.click()
            page.context.close()

    def test_metrics_wait_and_keep_input(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            page=self.open(width,'dashboard.html#pf-metrics')
            area=page.locator('#pf-metrics-section'); expect(area.get_by_text('130',exact=True).first).to_be_visible()
            for days,number in [(28,'151'),(7,'130')]:
                before=self.count(page,'pf_admin_site_counts')
                area.get_by_role('button',name=f'최근 {days}일').click()
                expect(area.get_by_text(number,exact=True).first).to_be_visible()
                self.assertEqual(self.count(page,'pf_admin_site_counts')-before,1)
            area.get_by_text('이번 달 숫자 적기',exact=True).click()
            note=area.get_by_label('메모 (개인정보 제외)'); note.fill('시험 저장 내용')
            name='admin_set_channel_monthly'
            page.evaluate('n=>{audit.fail=[n];audit.delay=[n]}',name)
            page.mouse.move(1,1)
            area.get_by_role('button',name='숫자 저장').dblclick()
            expect(area.get_by_text('저장됐는지 확인하지 못했습니다',exact=False).first).to_be_visible()
            expect(note).to_have_value('시험 저장 내용')
            self.assertEqual(self.count(page,name),1)
            print(width,'성과 숫자 저장: 1회, 입력 유지',flush=True)
            page.context.close()

    def test_recipient_lookup_retry(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            page=self.open(width,'alert-recipients.html')
            expect(page.locator('.recipient-row')).to_have_count(2)
            expect(page.get_by_text('이름 없음',exact=True)).to_be_visible()
            page.add_init_script("window.recipientFailure = true")
            page.route('**/js/config/supabaseConfig.js*',lambda r:r.fulfill(content_type='text/javascript',body=FIXTURE+"\nif(window.recipientFailure) audit.fail=['admin_alert_list'];"))
            page.reload()
            expect(page.get_by_text('목록을 불러오지 못했습니다.',exact=True)).to_be_visible()
            with self.subTest(width=width):
                retry=page.get_by_role('button',name='다시 불러오기',exact=True)
                self.assertFalse(page.locator('[data-recipient-empty]').is_visible(),'서버 오류를 빈 목록으로 표시합니다')
                page.evaluate('audit.fail=[]')
                url=page.url; before=self.count(page,'admin_alert_list')
                retry.click()
                expect(page.locator('.recipient-row')).to_have_count(2)
                self.assertEqual(self.count(page,'admin_alert_list')-before,1)
                self.assertEqual(page.url,url)
            rpc='admin_alert_invite'
            page.evaluate('n=>{audit.fail=[n];audit.delay=[n]}',rpc)
            name=page.get_by_label('받는 사람 이름')
            name.fill('가나다라마바사아자차카타파하'*4)
            page.locator('[data-invite-form] button').dblclick()
            expect(page.get_by_text('초대 링크를 만들지 못했습니다.',exact=False)).to_be_visible()
            expect(name).to_have_value('가나다라마바사아자차카타파하'*4)
            self.assertEqual(self.count(page,rpc),1)
            print(width,'받는 사람 초대: 1회, 입력 유지',flush=True)
            page.context.close()

    def test_offices(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            page=self.open(width,'dashboard.html#pf-offices')
            area=page.locator('#pf-offices-section')
            card=area.locator('fieldset').filter(has=page.get_by_text('예시 중개사무소',exact=True)).last
            expect(card).to_be_visible()
            for title,label in [('잠시 멈추기','잠시 멈춤 상태로 바꾸는 이유'),('탈퇴 처리','탈퇴 상태로 바꾸는 이유'),('역할마다 할 수 있는 일',None)]:
                summary=card.locator('summary').get_by_text(title,exact=True)
                summary.click()
                if label: expect(card.get_by_label(label,exact=True)).to_be_visible()
                else: expect(card.get_by_role('table')).to_be_visible()
                summary.click()
            for title,rpc,fields,checks in [
                ('등록 상태 기록','admin_record_office_registry',{'note':'시험 기록'},()),
                ('사람 초대','admin_issue_office_invite',{'display_name':'시험 직원'},('representative_confirmed',)),
                ('사무소 등록','admin_create_office',{'registration_no':'11710-2026-00004','office_name':'예시 새 사무소','address':'예시동 20번지','representative':'예시 대표','registered_phone':'02-000-0000'},('documents_checked','representative_checked')),
            ]:
                scope=area if title=='사무소 등록' else card
                summary=scope.locator('summary').get_by_text(title,exact=True)
                summary.click()
                if title=='사람 초대': scope.locator('[name=checked_source]').select_option('registrar')
                for key,value in fields.items(): scope.locator(f'[name={key}]:visible').fill(value)
                for key in checks: scope.locator(f'[name={key}]:visible').check()
                page.evaluate('n=>{audit.fail=[n];audit.delay=[n]}',rpc)
                scope.locator('button[type=submit]:visible').dblclick()
                expect(area.get_by_text('저장 결과를 확인하지 못했습니다.',exact=False)).to_be_visible()
                self.assertEqual(self.count(page,rpc),1)
                for key,value in fields.items(): expect(scope.locator(f'[name={key}]:visible')).to_have_value(value)
                summary.click()
                print(width,title,'1회, 입력 유지',flush=True)
            page.context.close()

    def test_withdrawals_after_query_failure(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            page=self.open(width,'dashboard.html#member-withdrawals')
            area=page.locator('[data-member-withdrawals]')
            expect(area.locator('article')).to_have_count(2)
            page.locator('a[href="#pf-offices"]:visible').first.click()
            expect(page.locator('#pf-offices-section')).to_be_visible()
            page.evaluate("audit.fail=['pf_members']")
            page.locator('a[href="#member-withdrawals"]:visible').first.click()
            expect(area.get_by_text('회원 탈퇴 요청을 불러오지 못했습니다.',exact=False)).to_be_visible()
            with self.subTest(width=width):
                page.evaluate('audit.fail=[]')
                url=page.url; before=self.count(page,'pf_members')
                area.get_by_role('button',name='다시 불러오기').click(timeout=1500)
                expect(area.locator('article')).to_have_count(2)
                self.assertEqual(self.count(page,'pf_members')-before,1)
                self.assertEqual(page.url,url)
            target='10000000-0000-4000-8000-000000000003'
            page.evaluate("id=>{audit.fail=['pf_members'];location.hash='member-withdrawals/'+id}",target)
            retry=area.get_by_role('button',name='다시 불러오기')
            expect(retry).to_be_visible()
            page.evaluate('audit.fail=[]')
            retry.click()
            expect(area.locator('article')).to_have_count(1)
            expect(area.locator('article')).to_contain_text(target)
            page.context.close()
