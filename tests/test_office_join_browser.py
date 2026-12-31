import json
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from tests.test_admin_help_browser import CHROME, PUBLIC, ROOT, QuietHandler, sync_playwright

ROW = {'id': '00000000-0000-4000-8000-000000000780', 'status': 'new', 'revision': 1,
       'office_name': '합성 중개사무소', 'registration_no': '00000-2000-00000',
       'applicant_name': '합성 신청인', 'role': '대표',
       'phone': '01000000000', 'message': '합성 메모', 'created_at': '2026-12-27T01:00:00Z'}


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class OfficeJoinBrowserTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(PUBLIC)))
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.thread.join)
        self.addCleanup(self.server.shutdown)
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def capture(self, page, name, scope, targets):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0)
        sizes = page.locator(targets).evaluate_all('els => els.filter(e => e.getClientRects().length).map(e => [e.textContent,e.getBoundingClientRect().width,e.getBoundingClientRect().height])')
        self.assertTrue(sizes)
        self.assertFalse([(t,w,h) for t,w,h in sizes if min(w,h) < 44])
        contrast = page.locator(scope).evaluate('''root => {
          const rgb = c => (c.match(/[\\d.]+/g) || []).map(Number);
          const composite = (front,back) => back.map((v,i) => v*(1-(front[3]??1))+front[i]*(front[3]??1));
          const lum = c => c.map(v => v/255).map(v => v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((l,v,i)=>l+v*[.2126,.7152,.0722][i],0);
          const failures = [];
          for(const e of [root,...root.querySelectorAll('*')]) {
            if (!e.getClientRects().length || e.matches(':disabled') || !(e.matches('input:not([type=checkbox]),select,textarea') || [...e.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()))) continue;
            const stack = [];
            for(let n=e;n;n=n.parentElement) stack.unshift(getComputedStyle(n));
            const bg=stack.reduce((c,s)=>composite(rgb(s.backgroundColor),c),[255,255,255]);
            const color=rgb(stack.at(-1).color);
            const l=[lum(bg),lum(composite(color,bg))].sort((a,b)=>a-b);
            const ratio=(l[1]+.05)/(l[0]+.05);
            if(ratio<4.5) failures.push([e.tagName,e.textContent.slice(0,40),ratio]);
          }
          return failures;
        }''')
        self.assertEqual(contrast, [])
        page.evaluate('window.scrollTo(0,0)')
        page.evaluate('document.fonts.ready')
        page.screenshot(path=ROOT / '.qa' / 'shots' / f'office-join-{name}.png', full_page=True, animations='disabled')

    def visitor(self, ctx, width):
        from playwright.sync_api import expect
        sent = []
        def api(route):
            if route.request.url.startswith((self.base + '/','https://fonts.googleapis.com/','https://fonts.gstatic.com/')):
                return route.continue_()
            if not route.request.url.endswith('/rpc/pf_submit_office_join'):
                return route.abort()
            headers = {'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}
            if route.request.method == 'OPTIONS':
                return route.fulfill(status=204, headers=headers)
            sent.append(route.request.post_data_json)
            if len(sent) == 1:
                return route.fulfill(status=400, headers=headers, json={'code':'P0001'})
            if len(sent) == 2:
                return route.abort()
            return route.fulfill(status=200, headers=headers, json=True)
        ctx.route('**/*', api)
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.goto(self.base + '/jamsilsari/office-join.html')
        form = page.locator('#join-form')
        go = form.get_by_role('button', name='신청서 보내기')
        go.click()
        expect(form.locator('#office_name')).to_be_focused()
        expect(form.locator('#join-status')).to_have_text('6개 항목을 확인해 주세요.')
        self.assertEqual(sent, [])
        self.capture(page, f'error-{width}', 'main', '#join-form :is(input:not([type=checkbox]),select,textarea,button,.check)')
        expect(form.locator('[name=representative]')).to_have_count(0)
        expect(form.locator('#join-privacy')).to_contain_text('그 뒤 바로 지워요.')
        for key in ('office_name','registration_no','applicant_name','phone','message'):
            form.locator(f'[name={key}]').fill(ROW[key])
        form.locator('[name=role]').select_option('대표')
        form.locator('[name=privacy_consent]').check()
        self.capture(page, f'form-{width}', 'main', '#join-form :is(input:not([type=checkbox]),select,textarea,button,.check)')
        go.click()
        expect(form.locator('#join-status')).to_contain_text('신청서를 보내지 못했어요')
        go.click()
        expect(form.locator('#join-status')).to_contain_text('신청서를 받았는지 확인하지 못했어요')
        go.click()
        expect(page.get_by_role('heading', name='신청을 받았어요')).to_be_visible()
        self.assertEqual(len(sent), 3)
        self.assertTrue(all(payload == sent[0] for payload in sent))
        self.assertNotIn('p_representative', sent[0])
        self.assertEqual(sent[0]['p_privacy_version'], 'office-join-078-v2')
        expect(page.locator('footer .disclosure strong')).to_be_visible()
        self.capture(page, f'receipt-{width}', 'main', '.seek-receipt a')

    def admin(self, ctx, width):
        from playwright.sync_api import expect
        ctx.route('**/*', lambda route: route.continue_() if route.request.url.startswith((self.base + '/','https://fonts.googleapis.com/','https://fonts.gstatic.com/')) else route.abort())
        admin = "{id:'00000000-0000-4000-8000-000000000789',app_metadata:{role:'admin'}}"
        ctx.route('**/js/services/authService.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
        const admin={admin};
        export const getCurrentSessionUser = async () => admin;
        export const refreshAdminSession = async () => ({{user:admin}});
        export const signOutAdmin = async () => {{}};
        '''))
        ctx.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
        const admin={admin}, row={json.dumps(ROW)};
        const query = new Proxy({{}}, {{get(_,k) {{return k==='then' ? ok=>ok({{data:[],count:0}}) : ()=>query;}}}});
        const client = {{auth:{{getUser:async()=>({{data:{{user:admin}}}}),getSession:async()=>({{data:{{session:{{user:admin}}}}}})}},from:()=>query,
          rpc(name,args) {{
            if(name==='pf_admin_list_office_joins') {{
              const open = ['new','checking'].includes(row.status);
              const visible = !row.forgotten && (!args.p_finished_only || !open);
              return {{data:args.p_count_only ? Number(visible && (args.p_finished_only || open)) : visible ? [structuredClone(row)] : []}};
            }}
            if(name==='pf_admin_update_office_join') {{row.status=args.p_status;row.revision++;return {{data:true}};}}
            if(name==='pf_admin_forget_office_join') {{row.forgotten=true;return {{data:true}};}}
            return query;
          }}}};
        export const getSupabaseClient=()=>client;
        export const resetSupabaseClient=()=>{{}};
        '''))
        page = ctx.new_page()
        page.set_default_timeout(7000)
        page.add_init_script('localStorage.setItem("lr-admin-guide-seen-v2", "1")')
        page.goto(self.base + '/admin/dashboard.html')
        heading = page.get_by_text('함께하고 싶다는 사무소 1곳')
        expect(heading).to_be_visible()
        page.locator('[data-admin-today] a[href="#office-joins"]').click()
        expect(page.locator('#office-join-heading')).to_be_focused()
        section = page.locator('.office-join-admin')
        expect(section.get_by_role('button', name='연락처 지우기')).to_be_disabled()
        section.get_by_role('button', name='확인 시작').click()
        expect(section.get_by_text('확인 중', exact=False)).to_be_visible()
        section.get_by_role('button', name='사무소 등록 칸에 채우기').click()
        form = page.get_by_role('form', name='회원 사무소 등록')
        for key in ('registration_no','office_name'):
            expect(form.locator(f'[name={key}]')).to_have_value(ROW[key])
        for key in ('representative','address','registered_phone'):
            expect(form.locator(f'[name={key}]')).to_have_value('')
        for key in ('documents_checked','representative_checked'):
            expect(form.locator(f'[name={key}]')).not_to_be_checked()
        expect(form.get_by_text('대표자는 공공 기록에 나온 이름을 적으세요.')).to_be_visible()
        self.capture(page, f'admin-{width}', '#pf-offices-body', '#pf-offices-body :is(button,input:not([type=checkbox]),summary,label:has(input[type=checkbox]))')
        page.on('dialog', lambda dialog: dialog.accept())
        section.get_by_role('button', name='거절').click()
        expect(section.get_by_text('거절함', exact=False)).to_be_visible()
        page.evaluate("location.hash = 'dashboard'")
        page.locator('[data-admin-today-tidy] > summary').click()
        expect(page.get_by_text('신청 끝난 사무소 연락처 지우기 1건')).to_be_visible()
        page.locator('[data-admin-today-tidy] a[href="#office-joins-forget"]').click()
        expect(page.locator('#office-join-heading')).to_have_text('연락처를 지울 이용 신청')
        expect(section.get_by_text(ROW['applicant_name'], exact=False)).to_be_visible()
        self.capture(page, f'cleanup-{width}', '.office-join-admin', '.office-join-admin :is(a,button)')
        section.get_by_role('button', name='연락처 지우기').click()
        expect(section.get_by_text('이 페이지에는 신청이 없어요.')).to_be_visible()
        expect(section.get_by_text(ROW['applicant_name'], exact=False)).to_have_count(0)
        page.evaluate("location.hash = 'dashboard'")
        expect(page.get_by_text('신청 끝난 사무소 연락처 지우기 1건')).to_have_count(0)

    def test_screens(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox','--disable-dev-shm-usage'])
            for width in (360,390,1280):
                for run in (self.visitor,self.admin):
                    with self.subTest(width=width, flow=run.__name__), browser.new_context(viewport={'width':width,'height':900}) as ctx:
                        run(ctx,width)
            browser.close()
