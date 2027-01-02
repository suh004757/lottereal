import os
import unittest
from pathlib import Path

from tests import test_admin_help_browser as harness

FIXTURE = r'''
export const admin = {id:'00000000-0000-4000-8000-000000000001',app_metadata:{role:'admin'},user_metadata:{name:'예시 관리자'}};
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const entries = Array.from({length:52},(_,i) => ({id:id(i+10),created_at:'2026-12-27T03:40:00Z',name:`예시 손님 ${i+1}`,phone:i===51?'010-0000-0052':'010-0000-0000',transaction_type:i%2?'전세':'월세',status:i%2?'read':'unread',listing_title:i===51?null:`예시 아파트 ${i+1}`,message:i===51?'특수문자 %_(), " 시험\n둘째 줄':'봄에 입주할 수 있는지 궁금합니다.'}));
const seeks = entries.map((r,i) => ({...r,id:id(i+1010),status:i%2?'contacted':'new',places:[`예시 동네 ${i+1}`],rooms:'2개',move_in:'즉시',budget_manwon:90000,needs:[r.message], publication_consent_version:null}));
const requests = entries.map((r,i) => ({...r,status:i%2?'reviewing':'new',owner_name:r.name,owner_phone:r.phone,address_text:`예시동 ${i+1}번지`,complex_name:i===0?'잠실엘스':null,property_type:'아파트',deposit_manwon:40000, description:r.message}));
const notes = [{inquiry_id:id(10),created_at:entries[0].created_at,body:'다음 주에 다시 연락하기로 함'}];
const state = globalThis.boardFixture = {entries,seeks,requests,notes,writes:0,fail:false,failWrite:false};
function query(rows=[], cfg={}) {
  let data=rows, mutation, single=false;
  const q = {
    select:()=>q, order:()=>q, or:()=>q, not:()=>q, in:()=>q, limit:()=>q, gte:()=>q, neq:()=>q,
    eq:(key,val)=>{data=data.filter(r=>r[key]===val); return q;},
    range:(first,last)=>{data=data.slice(first,last+1); return q;},
    maybeSingle:()=>{single=true; return q;}, single:()=>{single=true; return q;},
    update:values=>{mutation=()=>{for (const row of data) Object.assign(row,values);}; return q;},
    insert:values=>{mutation=()=>{data=values.map(r=>({...r,created_at:entries[0].created_at}));rows.push(...data);};return q;},
    then(resolve){
      if (cfg.canFail && state.fail || mutation && state.failWrite) return resolve({error:{message:'synthetic failure'}});
      if (mutation) { mutation();state.writes++; }
      return resolve({data:structuredClone(single ? data[0] ?? null : data),count:data.length,error:null});
    }
  }; return q;
}
const auth = {getUser:async()=>({data:{user:admin}}),getSession:async()=>({data:{session:{user:admin}}}),refreshSession:async()=>({data:{session:{user:admin}}})};
const client = {auth,from(name){return query(name==='inquiries'?entries:name==='inquiry_comments'?notes:[],{canFail:name==='inquiries'});},rpc(name,args){
  if(name==='pf_admin_m1_ready') return {data:true};
  if(name==='pf_admin_inquiry_thread') return {data:state.thread ||= []};
  if(name==='pf_admin_inquiry_answer') {
    (state.thread ||= []).push({sender:'office',signed_as:args.p_signed_as,body:args.p_body,created_at:'2026-12-28T01:00:00Z'});
    entries.find(r=>r.id===args.p_id).status='read';
    return {data:structuredClone(state.thread)};
  }
  if(name==='pf_admin_inquiry_delete') {
    if(state.failWrite) return {error:{message:'synthetic write failure'}};
    const index=entries.findIndex(r=>r.id===args.p_id);
    state.deletes=(state.deletes||0)+1;
    if(index>=0) entries.splice(index,1);
    return new Promise(done=>setTimeout(()=>done({data:index>=0}),300));
  }
  if(name==='admin_set_inquiry_status') {
    if(state.failWrite) return {error:{message:'synthetic write failure'}};
    const row=entries.find(r=>r.id===args.p_inquiry_id);
    if(!row) return {data:null};
    if(row.status===args.p_status || state.failIds?.includes(row.id)) return {error:{message:'synthetic row failure'}};
    row.status=args.p_status; state.writes++;
    return {data:structuredClone(row)};
  }
  if(name==='pf_admin_list_seeks') return query(seeks.filter(r=>!args.p_id||r.id===args.p_id).slice(args.p_offset,args.p_offset+50),{canFail:true});
  if(name==='admin_list_listing_requests') return query(requests.filter(r=>!args.status_filter||r.status===args.status_filter),{canFail:true});
  return query();
}};
export const getSupabaseClient = () => client;
export const resetSupabaseClient = () => {};
'''


@unittest.skipUnless(harness.sync_playwright and Path(harness.CHROME).is_file(), 'Chromium required')
class AdminBoardBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        harness.AdminHelpBrowserTests.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        harness.AdminHelpBrowserTests.tearDownClass.__func__(cls)

    def open(self, width, hash):
        context = self.browser.new_context(viewport={'width':width,'height':900}, is_mobile=width == 390, has_touch=width == 390)
        self.addCleanup(context.close)
        context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(self.base + '/') else r.abort())
        context.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=FIXTURE))
        context.route('**/js/services/authService.js', lambda r: r.fulfill(content_type='text/javascript', body='''
          import {admin} from '../config/supabaseConfig.js';
          export const getCurrentSessionUser=async()=>admin, refreshAdminSession=async()=>({user:admin}), signOutAdmin=async()=>{};
        '''))
        context.route('**/js/config/appConfig.js', lambda r: r.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase'};"))
        font = os.environ.get('ADMIN_BOARD_QA_FONT')
        if font:
            context.route('**/admin-board-test-font.ttf', lambda r: r.fulfill(path=font, content_type='font/ttf'))
            context.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(content_type='text/css',body="@font-face{font-family:'Noto Sans KR';src:url('/admin-board-test-font.ttf');font-weight:100 900}".replace('/admin-board-test-font.ttf',self.base+'/admin-board-test-font.ttf')))
        context.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2','1')")
        page = context.new_page()
        page.set_default_timeout(4500)
        errors = []
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(self.base + '/admin/dashboard.html#' + hash)
        return page,errors

    def snap(self,page,name):
        target = os.environ.get('ADMIN_BOARD_QA_SHOTS')
        if target:
            folder = Path(target)
            folder.mkdir(parents=True,exist_ok=True)
            page.evaluate('document.fonts.ready.then(() => true)')
            page.screenshot(path=folder / (name + '.png'), animations='disabled')

    def test_three_boards_search_pages_back_and_deep_links(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            for route,section,title,columns in (
                ('site-inquiries','inquiries','손님','고르기 번호 구분 거래 내용 이름 전화번호 날짜 상태'),
                ('seek-requests','inquiries','손님','고르기 번호 구분 거래 내용 이름 전화번호 날짜 상태'),
                ('listing-requests','pf-requests','집 내놓기 요청','거래 주소 가격 집_정보 이름 날짜 상태'),
            ):
                with self.subTest(width=width,route=route):
                    page,errors = self.open(width,route)
                    board = page.locator(f'#{section}-section .admin-board')
                    table = board.get_by_role('table',name=title,exact=True)
                    expect(table).to_be_visible()
                    expect(table.get_by_role('columnheader')).to_have_text([part.replace('_',' ') for part in columns.split()])
                    expect(board.get_by_text('모두 52건' if section == 'pf-requests' else '모두 104건',exact=False)).to_be_visible()
                    if route == 'seek-requests':
                        expect(board.get_by_role('combobox',name='상태',exact=True)).to_have_value('seek')
                        expect(board.get_by_text('검색 결과 52건',exact=False)).to_be_visible()
                        expect(table.get_by_role('cell',name='9억 이하',exact=False).first).to_be_visible()
                        expect(table.get_by_text('이하 이하',exact=False)).to_have_count(0)
                    if route == 'site-inquiries':
                        board.get_by_role('combobox',name='상태',exact=True).select_option('inquiry')
                        board.get_by_role('button',name='검색',exact=True).click()
                        expect(board.get_by_text('검색 결과 52건',exact=False)).to_be_visible()
                    subject = table.locator('tbody').get_by_role('button').first
                    for large in (False,True):
                        if large:
                            board.get_by_role('button',name='글자 크게').click()
                        self.assertEqual(board.evaluate('el=>getComputedStyle(el).fontSize'), '20px' if large else '17px')
                        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                        self.assertGreaterEqual(subject.bounding_box()['height'],48)
                        self.snap(page,f'{width}-{route}-{int(large)}-list')
                        subject.focus()
                        page.keyboard.press('Enter')
                        detail = board.get_by_role('table',name=title+' 내용')
                        expect(detail).to_be_visible()
                        if route == 'listing-requests' and not large:
                            expect(detail.get_by_text('잠실엘스', exact=True)).to_be_visible()
                        expect(board.get_by_role('heading',name=title+' 상세')).to_be_focused()
                        expect(board.get_by_role('link',name='전화하기')).to_have_attribute('href','tel:01000000000')
                        expect(board.get_by_role('link',name='문자 보내기')).to_have_attribute('href','sms:01000000000')
                        self.assertEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                        self.snap(page,f'{width}-{route}-{int(large)}-detail')
                        page.go_back()
                        expect(subject).to_be_focused()
                        page.locator('.admin-main').evaluate('el => el.scrollTop = 0')
                    board.get_by_role('button',name='2쪽',exact=True).click()
                    expect(table.locator('tbody').get_by_role('button')).to_have_count(2)
                    second_page_title = table.locator('tbody').get_by_role('button').first
                    second_page_title.click()
                    board.get_by_role('navigation',name='다른 글 보기').get_by_role('button',name='목록',exact=True).click()
                    expect(second_page_title).to_be_focused()
                    expect(board.get_by_role('button',name='2쪽',exact=True)).to_have_attribute('aria-current','page')
                    search = board.get_by_role('searchbox')
                    for value in ('01000000052','%_(), "'):
                        search.fill(value)
                        board.get_by_role('button',name='검색',exact=True).click()
                        expect(table.locator('tbody').get_by_role('button')).to_have_count(1)
                    table.locator('tbody').get_by_role('button').click()
                    expect(board.get_by_role('table',name=title+' 내용')).to_be_visible()
                    self.assertTrue(page.url.endswith('1061' if route == 'seek-requests' else '0061'))
                    page.reload()
                    expect(board.get_by_role('table',name=title+' 내용')).to_be_visible()
                    expect(board.get_by_role('button',name='글자 크게')).to_have_attribute('aria-pressed','true')
                    self.assertEqual(page.evaluate('boardFixture.writes'),0)
                    self.assertEqual(errors,[])
                    page.context.close()

    def test_customer_tabs_appear_only_once_something_arrived(self):
        from playwright.sync_api import expect
        page,errors = self.open(390,'site-inquiries')
        tabs = page.locator('.admin-area-tabs')
        expect(tabs.locator('a:visible')).to_have_count(2)
        page.evaluate("boardFixture.seeks.length = 0; boardFixture.requests.length = 0; location.hash = 'properties'")
        expect(tabs).to_be_hidden()
        page.evaluate("location.hash = 'site-inquiries'")
        expect(tabs).to_be_hidden()
        # A link from an alert still opens the screen and shows where it is.
        page.evaluate("location.hash = 'match-intros'")
        expect(tabs.locator('[aria-current=page]')).to_contain_text('소개할 손님')
        self.assertEqual(errors,[])

    def test_answer_marks_the_open_inquiry_read(self):
        from playwright.sync_api import expect
        for width in (390, 1280):
            page, errors = self.open(width,'dashboard')
            board = page.locator('#inquiries-section .admin-board')
            page.locator('[data-admin-today] li').filter(has_text='새 문의').get_by_role('link').click()
            board.get_by_role('button',name='예시 아파트 1',exact=True).click()
            expect(board.get_by_role('button',name='확인함으로 바꾸기')).to_be_visible()
            board.get_by_label('손님에게 답하기').fill('네, 토요일 오전에 볼 수 있습니다.')
            board.get_by_label('직책과 이름').fill('소속공인중개사 예시')
            board.get_by_role('button',name='답 남기기').click()
            expect(board.get_by_text('네, 토요일 오전에 볼 수 있습니다.')).to_be_visible()
            expect(board.get_by_role('button',name='새 문의로 바꾸기')).to_be_visible()
            expect(board.get_by_role('row',name='상태 확인함')).to_be_visible()
            expect(board.get_by_role('button',name='답했다고 문자로 알리기')).to_be_focused()
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
            self.snap(page,f'{width}-inquiry-answer')
            self.assertEqual(errors,[])

    def test_inquiry_failures_empty_and_manual_save(self):
        from playwright.sync_api import expect
        page, errors = self.open(390,'dashboard')
        board = page.locator('#inquiries-section .admin-board')
        page.evaluate('boardFixture.fail=true')
        page.locator('[data-admin-today] li').filter(has_text='새 문의').get_by_role('link').click()
        expect(board.get_by_text('목록을 불러오지 못했습니다.')).to_be_visible()
        expect(board.get_by_role('combobox',name='상태',exact=True)).to_have_value('unread')
        self.snap(page,'390-inquiry-load-failure')
        page.evaluate('boardFixture.fail=false')
        board.get_by_role('button',name='다시 시도').click()
        board.get_by_role('button',name='예시 아파트 1',exact=True).click()
        change = board.get_by_role('button',name='확인함으로 바꾸기')
        page.evaluate('boardFixture.failWrite=true')
        change.click()
        expect(board.get_by_text('상태를 저장하지 못했습니다.',exact=False)).to_be_visible()
        self.snap(page,'390-inquiry-save-failure')
        note = board.get_by_role('textbox',name='새 메모')
        note.fill('예시 메모 저장 시험')
        board.get_by_role('button',name='메모 남기기').click()
        expect(board.get_by_text('메모를 저장하지 못했습니다.',exact=False)).to_be_visible()
        expect(note).to_have_value('예시 메모 저장 시험')
        page.evaluate('boardFixture.failWrite=false')
        board.get_by_role('button',name='메모 남기기').click()
        expect(board.get_by_text('예시 메모 저장 시험')).to_be_visible()
        change.click()
        expect(board.get_by_role('button',name='새 문의로 바꾸기')).to_be_visible()
        self.assertEqual(page.evaluate('boardFixture.entries[0].status'),'read')
        page.evaluate('boardFixture.entries.length=boardFixture.seeks.length=0')
        page.goto(self.base+'/admin/dashboard.html#site-inquiries/00000000-0000-4000-8000-000000000099')
        expect(board.get_by_text('이 글을 찾지 못했습니다.',exact=False)).to_be_visible()
        board.get_by_role('button',name='목록',exact=True).click()
        board.get_by_role('button',name='다시 불러오기',exact=True).click()
        expect(board.get_by_text('아직 받은 글이 없습니다.')).to_be_visible()
        self.assertEqual(errors,[])

    def test_an_inquiry_is_erased_only_after_a_yes(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            with self.subTest(width=width):
                page,errors = self.open(width,'site-inquiries')
                board = page.locator('#inquiries-section .admin-board')
                asked,answer = [],[False]
                page.on('dialog',lambda d: (asked.append(d.message),d.accept() if answer[0] else d.dismiss()))
                total = page.evaluate('boardFixture.entries.length')
                board.get_by_role('button',name='예시 아파트 1',exact=True).click()
                erase = board.get_by_role('button',name='문의 지우기',exact=True)
                erase.click()
                self.assertIn('되돌릴 수 없습니다',asked[0])
                self.assertEqual(page.evaluate('boardFixture.entries.length'),total)
                answer[0] = True
                page.evaluate('boardFixture.failWrite=true')
                erase.click()
                expect(board.get_by_text('문의를 지우지 못했습니다.',exact=False)).to_be_visible()
                self.assertEqual(page.evaluate('boardFixture.entries.length'),total)
                page.evaluate('boardFixture.failWrite=false')
                self.snap(page,f'{width}-inquiry-delete')
                box = erase.bounding_box()
                self.assertGreaterEqual(round(box['height'],2),44)
                above = board.get_by_role('button',name='메모 남기기').bounding_box()
                self.assertGreaterEqual(round(box['y']-above['y']-above['height'],2),32)
                erase.evaluate('el => {el.click();el.click();}')
                expect(board.get_by_text('문의를 지웠습니다.',exact=False)).to_be_visible()
                expect(board.get_by_role('button',name='예시 아파트 1',exact=True)).to_have_count(0)
                self.assertEqual(page.evaluate('[boardFixture.entries.length,boardFixture.deletes,location.hash]'),[total-1,1,'#site-inquiries'])
                # Someone else erased it while the page was open.
                board.get_by_role('button',name='예시 아파트 2',exact=True).click()
                page.evaluate("boardFixture.entries.splice(boardFixture.entries.findIndex(r=>r.listing_title==='예시 아파트 2'),1)")
                erase.click()
                expect(board.get_by_text('이미 지워진 문의입니다.',exact=False)).to_be_visible()
                self.assertEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                self.assertEqual(errors,[])

    def test_inquiries_change_status_in_bulk(self):
        from playwright.sync_api import expect
        for width in (390,1280):
            with self.subTest(width=width):
                page,errors = self.open(width,'site-inquiries')
                board = page.locator('#inquiries-section .admin-board')
                bar = board.get_by_role('group',name='고른 글 한꺼번에 바꾸기')
                read = bar.get_by_role('button',name='확인함으로 바꾸기')
                unread = bar.get_by_role('button',name='새 문의로 바꾸기')
                everything = bar.get_by_role('checkbox',name='이 쪽 모두 고르기')
                expect(read).to_be_hidden()
                expect(unread).to_be_hidden()
                first = board.get_by_role('checkbox',name='예시 아파트 1 고르기',exact=True)
                box = first.locator('..').bounding_box()
                self.assertGreaterEqual(min(box['width'],box['height']),48)
                first.check()
                board.get_by_role('checkbox',name='예시 아파트 2 고르기',exact=True).check()
                expect(bar.get_by_text('2건 고름')).to_be_visible()
                self.assertTrue(everything.evaluate('el => el.indeterminate'))
                self.snap(page,f'{width}-inquiry-bulk')
                self.assertEqual(page.evaluate('document.documentElement.scrollWidth'),width)
                # One is already read, so only the new one is written.
                read.click()
                expect(board.get_by_text('1건을 확인함 상태로 바꿨습니다.',exact=False)).to_be_visible()
                self.assertEqual(page.evaluate('[boardFixture.writes,boardFixture.entries[0].status]'),[1,'read'])
                expect(read).to_be_hidden()
                # A partial failure stays picked, and the second page is never touched.
                page.evaluate('boardFixture.failIds=[boardFixture.entries[2].id]')
                everything.check()
                expect(bar.get_by_text('50건 고름')).to_be_visible()
                read.click()
                expect(board.get_by_text('1건은 바꾸지 못했습니다.',exact=False)).to_be_visible()
                expect(bar.get_by_text('1건 고름')).to_be_visible()
                expect(board.get_by_role('checkbox',name='예시 아파트 3 고르기',exact=True)).to_be_checked()
                self.assertEqual(page.evaluate("boardFixture.entries.map((r,i)=>r.status==='unread'?i:-1).filter(i=>i>=0)"),[2,50])
                page.evaluate('boardFixture.failIds=[]')
                read.click()
                expect(bar.get_by_text('건 고름')).to_have_count(0)
                self.assertEqual(page.evaluate('boardFixture.entries[2].status'),'read')
                # Moving to another page drops the selection.
                everything.check()
                board.get_by_role('button',name='2쪽',exact=True).click()
                expect(bar.get_by_text('건 고름')).to_have_count(0)
                self.assertEqual(errors,[])
                page.context.close()

    def test_scroll_and_keyboard_focus_restore_after_detail(self):
        from playwright.sync_api import expect
        page,errors = self.open(390,'site-inquiries')
        title = page.get_by_role('button',name='예시 아파트 30',exact=True)
        title.scroll_into_view_if_needed()
        scroller = page.locator('.admin-main')
        before = scroller.evaluate('el => el.scrollTop')
        self.assertGreater(before,900)
        title.click()
        self.assertEqual(scroller.evaluate('el => el.scrollTop'),0)
        page.go_back()
        expect(title).to_be_focused()
        self.assertAlmostEqual(scroller.evaluate('el => el.scrollTop'),before,delta=2)
        self.assertEqual(errors,[])
