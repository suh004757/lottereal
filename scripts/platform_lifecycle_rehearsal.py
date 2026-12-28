"""T8 lifecycle rehearsal: isolated synthetic Supabase only; requires asyncpg and Playwright."""
import argparse
import asyncio
import json
import shlex
from pathlib import Path
from secrets import token_hex, token_urlsafe
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--env-file', type=Path, required=True)
parser.add_argument('--host', choices=('host.docker.internal', '127.0.0.1', 'localhost'), required=True)
parser.add_argument('--fixture-admin-field', required=True, help='Name (not value) of the local Auth user-provisioning credential field')
parser.add_argument('--chromium', type=Path, required=True)
parser.add_argument('--out', type=Path, help='Optional directory for redacted 390px and 1280px evidence captures')
args = parser.parse_args()
if not __debug__ or not args.chromium.is_file():
    parser.error('require assertions and a local Chromium executable')
if args.out:
    args.out.mkdir(parents=True, exist_ok=True)

values = {}
for line in args.env_file.read_text().splitlines():
    key, sep, raw = line.partition('=')
    if sep and key.startswith('JSL_'):
        parts = shlex.split(raw, comments=True)
        if len(parts) == 1:
            values[key] = parts[0]
configured = urlsplit(values['JSL_SUPABASE_URL'])
if configured.scheme not in {'http','https'} or configured.hostname not in {'host.docker.internal','localhost','127.0.0.1'} or configured.port != 44321 or configured.username or configured.password or configured.path not in {'','/'} or configured.query or configured.fragment:
    raise SystemExit('Unexpected local API configuration; no request sent')
base = f'{configured.scheme}://{args.host}:44321'
client = build_opener(ProxyHandler({}), NoRedirect())
key = values['JSL_ANON_KEY']

def post(path, data, token=None, api_key=key) -> tuple[int, Any]:
    headers = {'apikey':api_key, 'Content-Type':'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        with client.open(Request(base + path, json.dumps(data).encode(), headers), timeout=8) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except HTTPError as exc:
        try:
            code = json.loads(exc.read()).get('code')
        except (ValueError, AttributeError):
            code = None
        return exc.code, {'code':code} if code in {'22023','42501','PGRST202'} else {}
    except (URLError, TimeoutError):
        return 0, {}

status, session = post('/auth/v1/token?grant_type=password', {'email':values['JSL_OUTSIDER_EMAIL'], 'password':values['JSL_OUTSIDER_PASSWORD']})
print('Synthetic Auth HTTP:', status)
if status != 200 or not session.get('access_token') or session.get('user',{}).get('id') != values['JSL_OUTSIDER_ID']:
    raise SystemExit(1)
status, _ = post('/rest/v1/rpc/member_list_my_listings', {}, session['access_token'])
print('Signed-in synthetic nonmember office ledger HTTP:', status)
if status != 403:
    raise SystemExit(2)


def checked(label, response, statuses=(200,), code=None):
    status, body = response
    ok = status in statuses and (code is None or isinstance(body,dict) and body.get('code') == code)
    print(f'{label}: HTTP {status} ({"pass" if ok else "fail"})', flush=True)
    if not ok:
        raise SystemExit(3)
    return body


def login(email, password, label):
    body = checked(label, post('/auth/v1/token?grant_type=password', {'email':email,'password':password}))
    return body['access_token']


def rpc(name, args, actor):
    return post('/rest/v1/rpc/' + name, args, actor)


admin = login(values['JSL_ADMIN_EMAIL'],values['JSL_ADMIN_PASSWORD'],'Admin synthetic login')
service = values[args.fixture_admin_field]
run = token_hex(6)
actors = []
for suffix in ('a','b','assistant'):
    email = f'sol-invite-{run}-{suffix}@example.com'
    password = token_urlsafe(32)
    checked('Create isolated synthetic identity', post('/auth/v1/admin/users', {'email':email,'password':password,'email_confirm':True},service,service),(200,201))
    actors.append(login(email,password,'Fixture user login'))

offices = []
try:
    office_name=f'합성 검증 {run} a'
    office_input={'registration_no':f'QA-{run}-a','office_name':office_name,'address':'서울 송파구 합성로 1','representative':'합성 검증인','registered_phone':'02-000-0000'}
    primary_invite = None
    from datetime import datetime
    from zoneinfo import ZoneInfo
    today = datetime.now(ZoneInfo('Asia/Seoul')).date().isoformat()
    payload = {'title':'합성 신규 매물','transaction_type':'월세','legal_display':{'location':'잠실동 40, 합성 101동','area':39,'use':'공동주택','floor':3,'total_floors':8,'rooms':2,'baths':1,'direction':'남향','direction_basis':'거실','approved_on':'2011-01-01','move_in':'즉시','parking':1.2,'parking_basis':'세대당','fee':0,'fee_basis':'관리비 없음','deposit':0,'rent':90},'mandate_basis':{'client_role':'소유자','requested_on':today,'scope':'월세 광고 허락'},'price_basis':{'kind':'의뢰인 제시','checked_on':today},'co_brokerage':True,'photo_paths':[]}
    from uuid import UUID
    listing=None
    def public_row():
        path='/rest/v1/pf_public_member_listings?select=id,transaction_type,legal_display,title,last_confirmed_at,operator_visited_on,member_visited_on,office_name,office_address,registration_no,registered_phone,representative,co_brokerage&id=eq.'+listing
        with client.open(Request(base+path,headers={'apikey':key,'Authorization':'Bearer '+key}),timeout=8) as resp:
            assert resp.status==200
            return json.load(resp)
    import os, mimetypes
    from tempfile import TemporaryDirectory
    from playwright.sync_api import sync_playwright
    public=Path.cwd()/'public'
    origin='https://sol-lifecycle-fixture.test'

    def intercept(route):
        req=route.request
        external=urlsplit(req.url)
        if external.scheme == 'https' and ((external.netloc == 'fonts.googleapis.com' and external.path == '/css2') or (external.netloc == 'fonts.gstatic.com' and external.path.startswith('/s/'))):
            route.continue_(); return
        if not req.url.startswith(origin+'/'):
            route.abort(); return
        u=urlsplit(req.url)
        if req.url==origin+'/auth/v1/user' and req.method=='GET':
            if req.all_headers().get('authorization')!='Bearer '+actors[0]:
                route.abort(); return
            route.fulfill(status=200,content_type='application/json',body=json.dumps(identity,ensure_ascii=False)); return
        if req.url==origin+'/rest/v1/rpc/claim_office_invite' and req.method=='POST':
            assert req.all_headers()['authorization']=='Bearer '+actors[0]
            body=json.loads(req.post_data or '{}')
            assert body=={'token':primary_invite,'declaration':'2026-12-28'}
            status,result=rpc('claim_office_invite',body,actors[0]); assert status==200 and result==offices[0]
            route.fulfill(status=status,content_type='application/json',body=json.dumps(result)); return
        if req.url==origin+'/qa-admin.html' and req.method=='GET':
            route.fulfill(content_type='text/html',body='<meta charset=utf-8><div id=pf-offices-body></div><div id=pf-member-queue-body></div>'); return
        if req.method=='POST' and u.path in ('/rest/v1/rpc/admin_member_listing_queue','/rest/v1/rpc/admin_resume_member_listing','/rest/v1/rpc/admin_list_offices','/rest/v1/rpc/admin_record_office_registry','/rest/v1/rpc/admin_create_office','/rest/v1/rpc/admin_issue_office_invite','/rest/v1/rpc/admin_set_office_status'):
            body=json.loads(req.post_data or '{}')
            if u.path.endswith('/admin_member_listing_queue'):
                assert body=={}
                status,result=rpc('admin_member_listing_queue',body,admin)
                assert status==200
                result=[row for row in result if row['listing_id']==listing]
            elif u.path.endswith('/admin_list_offices'):
                assert body=={}
                status,result=rpc('admin_list_offices',body,admin)
                assert status==200
                result=[row for row in result if row['id'] in offices]
            elif u.path.endswith('/admin_create_office'):
                assert not offices and body=={'payload':{**office_input,'documents_checked':True,'representative_checked':True}}
                status,result=rpc('admin_create_office',body,admin)
                assert status==200 and str(UUID(result))==result
                offices.append(result)
            elif u.path.endswith('/admin_issue_office_invite'):
                assert body=={'office_id':offices[0],'role':'대표','display_name':'합성 검증인'}
                status,result=rpc('admin_issue_office_invite',body,admin)
                assert status==200
            elif u.path.endswith('/admin_set_office_status'):
                assert body=={'office_id':offices[0],'new_status':'active','reason':'합성 활성화 확인'}
                status,result=rpc('admin_set_office_status',body,admin)
            elif u.path.endswith('/admin_record_office_registry'):
                assert body.get('registry_status') in ('영업','폐업')
                assert body=={'office_id':offices[0],'registry_status':body['registry_status'],'source':'land_seoul','sanction_type':None,'sanction_from':None,'sanction_to':None,'note':None}
                status,result=rpc('admin_record_office_registry',body,admin)
            else:
                assert body=={'listing_id':listing,'reason':'합성 재개 확인'}
                status,result=rpc('admin_resume_member_listing',body,admin)
            route.fulfill(status=200 if status==204 else status,content_type='application/json',body=json.dumps(result,ensure_ascii=False)); return
        if req.method=='POST' and u.path in ('/rest/v1/rpc/member_list_my_listings','/rest/v1/rpc/member_my_office_context','/rest/v1/rpc/member_post_listing'):
            assert req.all_headers()['authorization']=='Bearer '+actors[0]
            body=json.loads(req.post_data or '{}')
            status,result=post(u.path,body,actors[0]); assert status==200
            if u.path.endswith('/member_my_office_context'):
                assert result=={'office_id':offices[0],'role':'대표'}
            if u.path.endswith('/member_post_listing'):
                posted.append(result)
            route.fulfill(status=status,content_type='application/json',body=json.dumps(result,ensure_ascii=False)); return
        if req.url.startswith(origin+'/rest/v1/pf_public_member_listings?') and req.method=='GET':
            rows=public_row()
            route.fulfill(status=200,content_type='application/json',body=json.dumps(rows[0] if rows else None,ensure_ascii=False)); return
        if req.url==origin+'/rest/v1/rpc/report_member_listing' and req.method=='POST':
            body=json.loads(req.post_data or '{}')
            assert body=={'listing_id':listing,'kind':'거래완료'}
            status,_=rpc('report_member_listing',body,key)
            route.fulfill(status=status); return
        if req.method!='GET':
            route.abort(); return
        path=(public/u.path.lstrip('/')).resolve()
        if not path.is_relative_to(public) or not path.is_file():
            route.fulfill(status=404); return
        if path.name=='appConfig.js':
            route.fulfill(content_type='application/javascript',body='export const APP_CONFIG='+json.dumps({'SUPABASE_URL':origin,'SUPABASE_KEY':key})); return
        if path.name=='config.mjs':
            config=path.read_text().replace('MEMBER_LISTINGS_ENABLED = false','MEMBER_LISTINGS_ENABLED = true').replace('ENABLE_SIGN_IN = false','ENABLE_SIGN_IN = true')
            config=config.replace('MEMBER_INQUIRY_ROUTING_ENABLED = false','MEMBER_INQUIRY_ROUTING_ENABLED = true')
            route.fulfill(content_type='application/javascript',body=config); return
        route.fulfill(path=str(path),content_type='application/javascript' if path.suffix in ('.mjs','.js') else mimetypes.guess_type(str(path))[0])
    async def connect_fixture_db():
        import asyncpg
        dsn=values['JSL_DB_URL']; u=urlsplit(dsn)
        if u.scheme not in ('postgres','postgresql') or u.hostname not in ('host.docker.internal','localhost','127.0.0.1') or u.port!=44322 or u.path!='/postgres' or u.query or u.fragment: raise ValueError('local DB required')
        return await asyncpg.connect(dsn,host=args.host,port=44322,timeout=6,command_timeout=10)
    async def age_listing():
        conn=await connect_fixture_db()
        try:
            from uuid import UUID
            status=await conn.execute("UPDATE public.pf_member_listings SET last_confirmed_at=clock_timestamp()-interval '31 days' WHERE id=$1 AND office_id=$2",UUID(listing),UUID(offices[0]))
            assert status=='UPDATE 1'
            tx=conn.transaction()
            await tx.start()
            try:
                await conn.execute('LOCK TABLE public.pf_member_listings IN SHARE ROW EXCLUSIVE MODE')
                await conn.execute("UPDATE public.pf_member_listings SET last_confirmed_at=clock_timestamp()-interval '46 days' WHERE id=$1 AND office_id=$2",UUID(listing),UUID(offices[0]))
                targets=await conn.fetch("SELECT id FROM public.pf_member_listings WHERE status IN ('active','paused') AND notice_received_at IS NULL AND last_confirmed_at < clock_timestamp()-interval '45 days'")
                assert [str(r['id']) for r in targets]==[listing], 'expiry rehearsal requires exactly one eligible fixture'
                await conn.execute('SET LOCAL ROLE service_role')
                await conn.fetchval("SELECT set_config('request.jwt.claims',$1,true)", json.dumps({'role':'service_role'}))
                assert await conn.fetchval('SELECT public.pf_expire_member_listings()')==1
                await conn.execute('RESET ROLE')
                row=await conn.fetchrow('SELECT status,status_source FROM public.pf_member_listings WHERE id=$1',UUID(listing))
                assert tuple(row)==('unlisted','recheck_expired')
            finally:
                await tx.rollback()
            assert await conn.fetchval('SELECT status FROM public.pf_member_listings WHERE id=$1',UUID(listing))=='active'
            print('45-day expiry: exact fixture only, transactional rollback verified')
        finally:
            await conn.close()
    with TemporaryDirectory() as home,sync_playwright() as driver:
        browser=driver.chromium.launch(executable_path=str(args.chromium),args=['--no-sandbox','--disable-dev-shm-usage'],env={**os.environ,'HOME':home})
        def instrument(page):
            errors=[]
            page.on('console',lambda message: errors.append('console: '+message.text) if message.type == 'error' else None)
            page.on('pageerror',lambda error: errors.append('page: '+str(error)))
            return errors
        def observe(page,name,errors):
            for width in (390,1280):
                page.set_viewport_size({'width':width,'height':900})
                page.locator('body').wait_for()
                overflow=page.evaluate("Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth")
                assert overflow <= 1, f'{name} has {overflow}px horizontal overflow at {width}px'
                assert not errors, f'{name} browser errors: {errors}'
                if args.out:
                    page.screenshot(path=str(args.out/f'{name}-{width}.png'),full_page=True)
            page.set_viewport_size({'width':390,'height':820})
            print(f'{name}: 390/1280 overflow 0, console errors 0')
        with client.open(Request(base+'/auth/v1/user',headers={'apikey':key,'Authorization':'Bearer '+admin}),timeout=8) as response:
            assert json.load(response).get('app_metadata',{}).get('role')=='admin'
        operator=browser.new_page(viewport={'width':390,'height':820})
        operator_errors=instrument(operator)
        operator.route('**/*',intercept)
        operator.goto(origin+'/qa-admin.html')
        operator.evaluate("""async()=>{
          const {mountMemberOffices}=await import('/js/adminMemberOffices.mjs');
          const client={rpc:async(name,args)=>{
            const r=await fetch('/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(args)});
            return r.ok?{data:await r.json()}:{error:{code:'fixture_failure'}};
          }};
          window.adminFixture=mountMemberOffices({client,requireAdmin:async()=>{}});
          await adminFixture.activate('pf-offices');
        }""")
        operator.locator('#pf-offices-body > div > details > summary').filter(has_text='사무소 등록').click()
        setup=operator.get_by_role('form',name='회원 사무소 등록',exact=True)
        for name,val in office_input.items(): setup.locator(f'[name={name}]').fill(val)
        for name in ('documents_checked','representative_checked'): setup.locator(f'[name={name}]').check()
        setup.get_by_role('button',name='사무소 등록').click()
        card=operator.get_by_role('group',name=office_name,exact=True)
        card.locator('summary').filter(has_text='등록 상태 기록').click(timeout=8000)
        registry=card.get_by_role('form',name=office_name+' 등록 상태 기록',exact=True)
        registry.locator('[name=registry_status]').select_option('영업')
        registry.locator('[name=source]').select_option('land_seoul')
        registry.get_by_role('button',name='등록 상태 기록').click()
        operator.get_by_text('등록 상태를 기록했습니다.',exact=True).wait_for(timeout=8000)
        card.locator('summary').filter(has_text='활동으로').click()
        activate=card.get_by_role('form',name='활동으로',exact=True)
        activate.locator('[name=reason]').fill('합성 활성화 확인')
        activate.get_by_role('button',name='활동으로',exact=True).click()
        operator.get_by_text('사무소 상태를 바꿨습니다.',exact=True).wait_for(timeout=8000)
        card.locator('summary').filter(has_text='사람 초대').click(timeout=8000)
        invite_form=card.get_by_role('form',name=office_name+' 초대',exact=True)
        invite_form.locator('[name=role]').select_option('대표')
        invite_form.locator('[name=display_name]').fill('합성 검증인')
        invite_form.get_by_role('button',name='초대 링크 만들기').click()
        operator.get_by_text('초대 링크를 만들었습니다. 직접 전달해 주세요. 자동으로 보내지 않습니다.',exact=True).wait_for(timeout=8000)
        invite_link=operator.locator('#pf-offices-body code').inner_text(timeout=8000)
        primary_invite=urlsplit(invite_link).fragment
        assert len(primary_invite)==48 and not urlsplit(invite_link).query
        operator.locator('#pf-offices-body code').evaluate('(el)=>el.parentElement.remove()')
        observe(operator,'01-admin-office-invite',operator_errors)
        from time import time
        with client.open(Request(base+'/auth/v1/user',headers={'apikey':key,'Authorization':'Bearer '+actors[0]}),timeout=8) as response:
            identity=json.load(response)
        invite_page=browser.new_page(viewport={'width':390,'height':820})
        invite_errors=instrument(invite_page)
        signed={'access_token':actors[0],'refresh_token':'synthetic-only','expires_at':int(time())+900,'user':identity}
        invite_page.add_init_script('localStorage.setItem("jamsilsari-member-session",'+json.dumps(json.dumps(signed))+');')
        invite_page.route('**/*',intercept)
        invite_page.goto(origin+'/jamsilsari/office-invite.html#'+primary_invite)
        invite_page.get_by_role('checkbox').check(timeout=8000)
        invite_page.get_by_role('button',name='이 계정으로 수락').click(timeout=8000)
        invite_page.get_by_text('사무소에 연결되었습니다.',exact=True).wait_for(timeout=8000)
        assert not urlsplit(invite_page.url).fragment
        observe(invite_page,'02-office-invite-accepted',invite_errors)
        posted=[]
        invite_page.goto(origin+'/jamsilsari/office.html')
        invite_page.get_by_text('아직 게시한 매물이 없습니다.',exact=True).wait_for(timeout=8000)
        invite_page.on('dialog',lambda dialog:dialog.accept())
        invite_page.locator('#office-paste').fill('월세 0/90\n서울 송파구 잠실동 40\n전용 39㎡\n3/8층\n방 2 욕실 1')
        invite_page.get_by_role('button',name='입력 후보 확인').click()
        invite_page.locator('#office-paste-output').get_by_text('월세',exact=True).wait_for()
        invite_page.get_by_role('button',name='빈 입력칸에 채우기').click()
        assert invite_page.locator('select[name=transaction_type]').input_value() == '월세'
        assert invite_page.locator('input[name=deposit]').input_value() == '0'
        assert invite_page.locator('input[name=rent]').input_value() == '90'
        for name,val in [('client_role','소유자'),('scope','인터넷 광고 모두'),('kind','의뢰인 제시'),('parking_basis',payload['legal_display']['parking_basis']),('fee_basis',payload['legal_display']['fee_basis'])]:
            invite_page.locator(f'select[name={name}]').select_option(val)
        invite_page.locator('[name=co_brokerage]').check()
        fields={'title':payload['title'],**payload['legal_display'],'requested_on':today,'checked_on':today}
        for name,val in fields.items():
            if name in ('parking_basis','fee_basis'): continue
            invite_page.locator(f'input[name={name}]').fill(str(val))
        invite_page.get_by_role('button',name='게시 내용 확인').click()
        invite_page.get_by_text('매물을 게시했습니다.',exact=False).wait_for(timeout=10000)
        assert len(posted)==1
        listing=posted[0]; assert str(UUID(listing))==listing
        observe(invite_page,'03-office-paste-posted',invite_errors)
        invite_page.close()
        url=origin+'/jamsilsari/listing.html?id='+listing+'&source=member'
        page=browser.new_page(viewport={'width':390,'height':820}); page_errors=instrument(page); page.route('**/*',intercept)
        def visible():
            page.goto(url); page.get_by_role('heading',name='현장 방문 기록').wait_for(timeout=6000)
        def hidden():
            assert public_row()==[]
            page.goto(url); page.get_by_text('지금은 볼 수 없는 매물입니다.',exact=True).wait_for(timeout=6000)
        visible(); observe(page,'04-public-member-detail',page_errors)
        page.get_by_text('이 문의를 받는 곳',exact=True).wait_for()
        routed=page.get_by_role('link',name='롯데부동산에 공동중개 문의',exact=True)
        assert routed.get_attribute('href').startswith('tel:')
        assert page.get_by_text('이 화면은 손님 연락처를 광고주에게 전달하지 않으며',exact=False).is_visible()
        observe(page,'10-member-inquiry-routed',page_errors)
        page.get_by_text('매물 신고',exact=True).click(); page.get_by_role('button',name='신고 접수').click()
        page.get_by_text('신고를 접수했습니다.',exact=True).wait_for(timeout=6000); observe(page,'05-public-report-confirmed',page_errors); hidden()
        rows=checked('Read back reported fixture',rpc('member_list_my_listings',{},actors[0]))
        assert [(row['status'],row['status_source']) for row in rows if row['id']==listing]==[('paused','report')]
        operator.evaluate("adminFixture.activate('pf-member-queue')")
        row=operator.get_by_role('group',name=payload['title'],exact=True)
        observe(operator,'06-admin-paused-queue',operator_errors)
        row.locator('summary').filter(has_text='다시 게시').click(timeout=8000)
        resume=row.get_by_role('form',name='다시 게시',exact=True)
        resume.locator('[name=reason]').fill('합성 재개 확인')
        resume.get_by_role('button',name='다시 게시',exact=True).click()
        operator.get_by_text('다시 게시했습니다. 신고는 「유지」로 정리했습니다.',exact=True).wait_for(timeout=8000)
        observe(operator,'07-admin-listing-resumed',operator_errors)
        visible(); observe(page,'08-public-listing-resumed',page_errors)
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=1) as worker:
            worker.submit(lambda: asyncio.run(age_listing())).result(timeout=25)
        hidden()
        checked('Confirm aged fixture',rpc('member_confirm_listing',{'listing_id':listing},actors[0]),(200,204)); visible()
        operator.evaluate("adminFixture.activate('pf-offices')")
        card=operator.get_by_role('group',name='합성 검증 '+run+' a',exact=True)
        card.locator('summary').filter(has_text='등록 상태 기록').click(timeout=8000)
        registry=card.get_by_role('form',name='합성 검증 '+run+' a 등록 상태 기록',exact=True)
        registry.locator('[name=registry_status]').select_option('폐업')
        registry.locator('[name=source]').select_option('land_seoul')
        registry.get_by_role('button',name='등록 상태 기록').click()
        operator.get_by_text('등록 상태를 기록했습니다.',exact=True).wait_for(timeout=8000)
        observe(operator,'09-admin-office-closed',operator_errors)
        operator.close(); hidden()
        checked('Unlist exact fixture',rpc('member_close_listing',{'listing_id':listing,'new_status':'unlisted','source':'member'},actors[0]),(200,204))
        browser.close()
    print('Real Auth/REST and Chromium lifecycle through office closure passed')

finally:
    for office in offices:
        args_close={'office_id':office,'new_status':'left','reason':'합성 시나리오 종료'}
        response=rpc('admin_set_office_status',args_close,admin)
        if response[0]==0:
            rows=checked('Reconcile synthetic office after uncertain response',rpc('admin_list_offices',{},admin))
            actual=next((row['status'] for row in rows if row['id']==office),None)
            if actual=='left':
                response=(204,None)
            elif actual in ('active','invited','suspended'):
                response=rpc('admin_set_office_status',args_close,admin)
        checked('Disable only the created synthetic office',response,(200,204))
    if offices:
        rows = checked('Read back office cleanup',rpc('admin_list_offices',{},admin))
        if {row['id'] for row in rows if row['id'] in offices and row['status']=='left'} != set(offices):
            raise SystemExit('Exact office cleanup was not verified')
