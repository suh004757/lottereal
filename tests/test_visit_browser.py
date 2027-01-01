"""Public and broker UI checks, entirely on synthetic fixtures."""
import json
import os
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
import unittest
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_listing_number_browser import AD, OWN, CLIENT

ORIGIN = 'http://127.0.0.1'
TOKEN = '7' * 64
TEST_ADDRESS = '시험시 가상구 예시로 000'
CLIENT = CLIENT.replace("async rpc(name,args){", "async rpc(name,args){if(name==='pf_submit_visit_with_status'){window.submitted=args;return {data:{token:'" + TOKEN + "'}};}")


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class VisitBrowserTest(unittest.TestCase):
    def run_at(self, width, check):
        with sync_playwright() as pw, pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) as browser:
            with browser.new_context(viewport={'width': width, 'height': 900}) as context:
                page = context.new_page()
                page.set_default_timeout(5000)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                check(context, page)
                self.assertEqual(errors, [])

    def snap(self, page, name, capture=True):
        self.assertEqual(page.evaluate('document.documentElement.scrollWidth - innerWidth'), 0, name)
        if capture and (target := os.environ.get('VISIT_074_CAPTURES')):
            page.screenshot(path=str(Path(target) / (name + '.png')), full_page=True)

    def fixture(self, context, state, enabled):
        def route(r):
            url = urlsplit(r.request.url)
            if url.hostname != '127.0.0.1':
                return r.abort()
            if url.path == '/js/config/appConfig.js':
                return r.fulfill(body="export const APP_CONFIG={SUPABASE_URL:location.origin,SUPABASE_KEY:'test-only'}", content_type='text/javascript')
            if url.path == '/jamsilsari/js/client.mjs':
                return r.fulfill(body=CLIENT, content_type='text/javascript')
            if url.path.startswith('/rest/v1/rpc/'):
                name = url.path.rsplit('/', 1)[-1]
                if name == 'pf_count_event':
                    self.assertEqual(set(r.request.post_data_json), {'p_event', 'p_listing', 'p_source'})
                    return r.fulfill(status=204)
                if name == 'pf_visit_enabled':
                    return r.fulfill(status=404, body='') if enabled[0] is None else r.fulfill(json=enabled[0])
                if name == 'pf_listing_sun_read':
                    return r.fulfill(json={'direction': '동향', 'direction_basis': '거실 기준', 'winter': [1.4, 1.6], 'spring': [0, 6.3], 'summer': [0, 0.1], 'computed_on': '2026-12-29', 'has_scene': True})
                if name == 'pf_listing_sun_scene':
                    return r.fulfill(json={'b': [[12, [-5, -5, 5, -5, 5, 5, -5, 5]], [15, [9, -6, 18, -6, 18, 6, 9, 6]], [9, [-20, -5, -10, -5, -10, 5, -20, 5]]], 'wall': [5, -5, 5, 5], 'z': [6, 9], 'dir': '동향'})
                if name == 'pf_request_status_read':
                    return r.fulfill(content_type='application/json', body='null')
                args = r.request.post_data_json
                self.assertEqual(args['p_token'], TOKEN)
                self.assertNotIn('referer', r.request.headers)
                if name == 'pf_visit_status_change':
                    self.assertEqual(args['p_revision'], state['revision'])
                    if args['p_action'] == 'reschedule':
                        state.update(status='new', days=args['p_days'], times=args['p_times'], reason=None)
                    else:
                        self.assertEqual(args['p_action'], 'cancel')
                        state.update(status='cancelled')
                    state['revision'] += 1
                return r.fulfill(json=state)
            path = (PUBLIC / url.path.lstrip('/')).resolve()
            if path.is_relative_to(PUBLIC) and path.is_file():
                if url.path in ('/jamsilsari/listing.html', '/jamsilsari/status.html'):
                    body, replaced = re.subn(r'<p>서울특별시 [^<]+</p>', f'<p>{TEST_ADDRESS}</p>', path.read_text())
                    self.assertEqual(replaced, 1)
                    return r.fulfill(body=body, content_type='text/html; charset=utf-8')
                return r.fulfill(path=path, content_type='text/javascript' if path.suffix in ('.js', '.mjs') else None)
            return r.fulfill(status=404)
        context.route('**/*', route)

    def visit(self, context, page, width):
        from playwright.sync_api import expect
        state: dict[str, Any] = dict(kind='visit', status='new', listing_id=AD, listing_number='시험 1번', transaction_type='전세',
                     dong='삼전동', amount=12300, monthly=None, revision=0, available=True, reason=None,
                     days=[], times=[], passed=False)
        self.fixture(context, state, [True])
        page.clock.set_fixed_time(datetime(2026, 10, 8, tzinfo=UTC))
        page.goto(ORIGIN + '/jamsilsari/listing.html?id=' + AD)
        bar = page.locator('.detail-actions')
        start = bar.get_by_role('link', name='이 집 보고 싶어요')
        expect(start).to_be_visible()
        expect(bar.get_by_role('link')).to_have_count(2)
        expect(page.locator('.detail-quick' if width < 704 else '.contact-slip').get_by_role('button', name='찜하기')).to_be_visible()
        call = bar.get_by_role('link', name='전화 문의')
        if width < 700:
            self.assertAlmostEqual(start.bounding_box()['y'], call.bounding_box()['y'], delta=2)
            self.assertEqual(bar.evaluate('n => getComputedStyle(n).position'), 'fixed')
        else:
            whole, primary, phone = (node.bounding_box() for node in (bar, start, call))
            favorite = bar.get_by_role('button', name='찜하기').bounding_box()
            title = page.get_by_role('heading', name='이 매물 문의').bounding_box()
            description = page.locator('.contact-slip > p').first.bounding_box()
            self.assertLess(title['y'] + title['height'], primary['y'])
            self.assertAlmostEqual(primary['width'], whole['width'], delta=1)
            self.assertLess(primary['y'] + primary['height'], phone['y'])
            self.assertAlmostEqual(phone['y'], favorite['y'], delta=1)
            self.assertAlmostEqual(phone['width'], favorite['width'], delta=1)
            self.assertGreaterEqual(description['y'] - whole['y'] - whole['height'], 16)
        share = page.locator('.share-control').bounding_box()
        tags = page.locator('.detail-top .tags').bounding_box()
        if width < 704:
            self.assertLessEqual(share['y'] + share['height'], tags['y'])
        else:
            self.assertGreaterEqual(share['y'] - tags['y'] - tags['height'], 12)
        for selector in ('.contact-disclosure', 'footer .disclosure'):
            expect(page.locator(selector).get_by_text(TEST_ADDRESS)).to_be_visible()
        notice = page.locator('.lr-analytics-notice')
        if width < 700:
            expect(notice).to_be_visible()
            banner, bottom = notice.bounding_box(), bar.bounding_box()
            self.assertLessEqual(banner['y'] + banner['height'], bottom['y'])
        page.get_by_role('button', name='필수 기능만').click()
        sun = page.locator('.sun-hours')
        self.assertEqual(sun.locator('dd').all_text_contents(), ['약 1시간 30분', '6시간 30분 이하', '거의 안 들어요'])
        expect(sun).to_contain_text('실제와 다를 수 있으니')
        sun.get_by_text('어떻게 계산했나요?').click()
        expect(sun).to_contain_text('자세한 값은 적지 않아요')
        self.snap(page, f'listing-{width}')
        sun.get_by_text('어떻게 계산했나요?').click()
        sun.get_by_role('button', name='3D로 보기').click()
        expect(sun.locator('.sun-scene-canvas')).to_be_visible()
        expect(sun.get_by_role('button', name='3D로 보기')).to_have_count(0)
        status = sun.locator('.sun-scene-status')
        expect(status).to_contain_text(re.compile('해가 들어요|일부만 들어요|그늘이에요'))
        before = status.inner_text()
        sun.get_by_role('slider').focus()
        page.keyboard.press('ArrowRight')
        self.assertNotEqual(status.inner_text(), before)
        sun.get_by_role('button', name='여름').click()
        expect(sun.get_by_role('button', name='여름')).to_have_attribute('aria-pressed', 'true')
        self.snap(page, f'scene-{width}')
        start.click()
        form = page.locator('#visit-form')
        expect(form).to_be_visible()
        expect(page.get_by_text('광고 중', exact=True)).to_be_visible()
        date = form.locator('.visit-chips').first.locator('label')
        expect(date).to_have_count(14)
        grid = form.locator('.visit-chips').first
        self.assertEqual(len(grid.evaluate('n => getComputedStyle(n).gridTemplateColumns.split(" ")')), 3 if width < 700 else 4)
        self.assertTrue(date.locator('span').evaluate_all('''nodes => nodes.every(node => {
          const range = document.createRange(); range.selectNodeContents(node);
          const r = range.getBoundingClientRect(), chip = node.getBoundingClientRect();
          return range.getClientRects().length === 1 && r.left >= chip.left && r.right <= chip.right;
        })'''))
        details = form.get_by_text('개인정보 수집·이용 자세히', exact=True)
        details.click()
        policy = form.get_by_role('link', name='개인정보 처리방침 보기')
        expect(policy).to_have_attribute('href', '../privacy.html#visit-privacy')
        with context.new_page() as privacy:
            privacy.goto(ORIGIN + '/privacy.html#visit-privacy')
            expect(privacy.locator('#visit-privacy + p')).to_contain_text('30일')
            expect(privacy.locator('#visit-privacy + p')).to_contain_text('전화번호를 삭제합니다')
        details.click()
        for i in range(3):
            date.nth(i).click()
        expect(date.nth(3).locator('input')).to_be_disabled()
        first = date.first.locator('input')
        first.focus()
        page.keyboard.press('Space')
        expect(first).not_to_be_checked()
        expect(date.nth(3).locator('input')).to_be_enabled()
        form.get_by_text('오후', exact=True).click()
        self.assertEqual(form.locator('input:not([type=checkbox]), select, textarea').evaluate_all(
            'nodes => nodes.map(node => node.name)'), ['phone'])
        form.get_by_label('전화번호').fill('01000000741')
        form.get_by_text('집 보기 약속 잡기를 위한', exact=False).click()
        self.snap(page, f'visit-{width}')
        form.get_by_role('button', name='보고 싶다고 남기기').click()
        expect(page.get_by_role('heading', name='남겨 주셔서 고마워요')).to_be_visible()
        sent = page.evaluate('window.submitted')
        self.assertEqual(set(sent), {'p_listing_id', 'p_days', 'p_times', 'p_phone', 'p_privacy_version'})
        self.assertEqual(sent['p_privacy_version'], 'visit-074-v1')
        self.assertEqual(sent['p_listing_id'], AD)
        self.assertEqual(len(sent['p_days']), 2)
        self.assertEqual(sent['p_times'], ['afternoon'])
        state.update(days=sent['p_days'], times=sent['p_times'])
        page.get_by_role('link', name='진행 상황 보기').click()
        expect(page.get_by_text('접수했어요')).to_be_visible()
        self.assertNotIn(TOKEN, page.url)
        page.get_by_role('button', name='날짜 다시 고르기').click()
        page.locator('#visit-status-content .visit-chips').first.locator('label').last.click()
        page.get_by_role('button', name='바꾼 날짜 남기기').click()
        expect(page.get_by_role('button', name='바꾼 날짜 남기기')).to_have_count(0)
        self.assertEqual(len(state['days']), 3)
        state.update(status='declined', reason='dates')
        page.reload()
        expect(page.get_by_text('그 날짜가 안 돼요')).to_be_visible()
        expect(page.locator(f'#visit-status-content a[href="listing.html?id={OWN}"]')).to_be_visible()
        self.snap(page, f'visit-declined-{width}')
        page.get_by_role('button', name='취소할게요').click()
        page.get_by_role('button', name='요청 취소하기').click()
        expect(page.get_by_text('취소했어요')).to_be_visible()
        state.update(status='confirmed', available=True, passed=True, agreed_day=state['days'][0], agreed_time='afternoon')
        page.reload()
        expect(page.get_by_text('보고 오셨어요?', exact=False)).to_be_visible()
        expect(page.get_by_role('link', name='조건 남기기')).to_have_attribute('href','seek.html?type=%EC%A0%84%EC%84%B8&place=%EC%82%BC%EC%A0%84%EB%8F%99&maxPrice=12300')

    def test_public_at_360(self): self.run_at(360, lambda c,p: self.visit(c,p,360))
    def test_public_at_390(self): self.run_at(390, lambda c,p: self.visit(c,p,390))
    def test_public_at_1280(self): self.run_at(1280, lambda c,p: self.visit(c,p,1280))

    def test_flag_off_missing_function_and_missing_listing(self):
        from playwright.sync_api import expect
        def exercise(context, page):
            flag: list[bool | None] = [False]
            self.fixture(context, {}, flag)
            listing = ORIGIN + '/jamsilsari/listing.html?id=' + AD
            for value in (False, None):
                flag[0] = value
                with page.expect_response('**/pf_visit_enabled'):
                    page.goto(listing)
                expect(page.locator('.detail-quick').get_by_role('button', name='찜하기')).to_be_visible()
                expect(page.locator('.detail-actions').get_by_role('link', name='전화 문의')).to_be_visible()
                expect(page.get_by_role('link', name='이 집 보고 싶어요')).to_have_count(0)
                page.goto(ORIGIN + '/jamsilsari/visit.html?id=' + AD)
                expect(page.locator('#visit-unavailable')).to_be_visible()
            flag[0] = True
            page.goto(ORIGIN + '/jamsilsari/listing.html?id=missing')
            expect(page.get_by_text('거래가 끝났거나 내려간 매물입니다')).to_be_visible()
            expect(page.get_by_role('link', name='이 집 보고 싶어요')).to_have_count(0)
        self.run_at(390, exercise)

    def broker(self, context, page, width, modern=True):
        from playwright.sync_api import expect
        self.fixture(context, {}, [True])
        page.set_viewport_size({'width': width, 'height': 1400 if width == 390 else 1050})
        day = datetime.now(ZoneInfo('Asia/Seoul')).date()
        days = [(day + timedelta(days=i)).isoformat() for i in (1, 2, 3)]
        row = dict(id=AD, listing_number='시험 1번', listing_id=AD, status='new', transaction_type='전세', amount=12300,
                   preferred_days=days, preferred_times=['morning', 'afternoon', 'evening'], phone='01000000742',
                   dong='삼전동', revision=0)
        admin = "{id:'00000000-0000-4000-8000-000000000048',app_metadata:{role:'admin'}}"
        context.route('**/js/services/authService.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
          const admin={admin};
          export const getCurrentSessionUser=async()=>admin;
          export const refreshAdminSession=async()=>({{user:admin}});
          export const signOutAdmin=async()=>{{}};
        '''))
        context.route('**/js/config/supabaseConfig.js', lambda r: r.fulfill(content_type='text/javascript', body=f'''
          const admin={admin}, initial={json.dumps(row)}, modern={json.dumps(modern)};
          let visits=[initial,{{...initial,id:'{OWN}',listing_number:'시험 2번'}}];
          window.calls=[];
          const query = (data=[]) => new Proxy({{}}, {{get(_, key) {{
            if(key==='then') return resolve=>resolve({{data:structuredClone(data),count:data.length}});
            return ()=>query(data);
          }}}});
          const client = {{auth:{{getUser:async()=>({{data:{{user:admin}}}}),getSession:async()=>({{data:{{session:{{user:admin}}}}}})}},
            from:()=>query(),rpc(name,args){{
              if(name==='pf_admin_list_visits') return query(visits.map(v=>modern ? {{...v,can_forget:v.status==='declined',forget_review_due:v.status==='declined'}} : v));
              if(name==='pf_admin_visit_today') return query([visits.filter(v=>v.status==='new').length,0,...(modern?[visits.filter(v=>v.status==='declined').length]:[])]);
              if(name==='pf_admin_forget_visit' && modern) {{
                window.calls.push([name,args]);
                const match=visits.find(v=>v.id===args.p_id);
                if(!match || match.status!=='declined' || match.revision!==args.p_revision) return {{error:{{code:'40001'}}}};
                visits=visits.filter(v=>v!==match);return {{data:true}};
              }}
              if(name!=='pf_admin_update_visit') return query();
              window.calls.push([name,args]);
              const row=visits.find(v=>v.id===args.p_id);
              if(row.revision!==args.p_revision) return {{error:{{code:'40001'}}}};
              Object.assign(row,{{status:args.p_reason?'declined':'confirmed',reason:args.p_reason,
                agreed_day:args.p_day,agreed_time:args.p_time,revision:row.revision+1}});
              return {{data:true}};
            }}
          }};
          export const getSupabaseClient=()=>client;
          export const resetSupabaseClient=()=>{{}};
        '''))
        page.goto(ORIGIN + '/admin/dashboard.html#seek-requests')
        page.keyboard.press('Escape')
        section = page.locator('#inquiries-section [data-admin-visits]')
        first = section.get_by_role('article').first

        def broker_snap(state):
            page.evaluate('window.scrollTo(0,0)')
            self.assertTrue(section.evaluate('''root => {
              const body = getComputedStyle(root).getPropertyValue('--admin-font-size-body').trim();
              const card = root.querySelector('article');
              if (!body || getComputedStyle(card).fontSize !== body) return false;
              return [...root.querySelectorAll('article')].every(card => {
                const box=card.getBoundingClientRect();
                const children=[...card.querySelectorAll('h4,p,time,button,a,span')].filter(n=>n.getClientRects().length);
                return children.every((node,i) => {
                  const r=node.getBoundingClientRect();
                  return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom &&
                    children.slice(i+1).every(other => {
                      const s=other.getBoundingClientRect();
                      return r.right <= s.left || s.right <= r.left || r.bottom <= s.top || s.bottom <= r.top;
                    });
                });
              });
            }'''))
            self.snap(page, f'visit-admin-{width}-{state}')

        expect(first.get_by_role('link', name='01000000742')).to_be_visible()
        expect(first.get_by_role('button', name='전화번호 지우기')).to_have_count(0)
        expect(first.get_by_role('group')).to_have_count(3)
        groups = first.get_by_role('group').all()
        for group in groups:
            expect(group.get_by_role('button')).to_have_count(3)
            date_box = group.locator('time').bounding_box()
            slot_boxes = [button.bounding_box() for button in group.get_by_role('button').all()]
            self.assertTrue(all(box['x'] >= date_box['x'] + date_box['width'] for box in slot_boxes))
            self.assertEqual(len({box['y'] for box in slot_boxes}), 1)
        broker_snap('new')
        groups[1].get_by_role('button', name='오후').click()
        expect(first.get_by_text('날짜를 정했어요')).to_be_visible()
        expect(first.get_by_role('button', name='전화번호 지우기')).to_have_count(0)
        expect(first.get_by_text('약속:', exact=False)).to_contain_text('오후')
        expect(first.get_by_role('group')).to_have_count(0)
        broker_snap('confirmed')
        first.get_by_role('button', name='약속 취소하기').click()
        for reason in ('이미 거래됐어요', '그 날짜가 안 돼요', '집주인 확인이 필요해요'):
            expect(first.get_by_role('button', name=reason)).to_be_visible()
        first.get_by_role('button', name='이미 거래됐어요').click()
        expect(first.get_by_text('이번엔 어려워요: 이미 거래됐어요')).to_be_visible()
        expect(first.get_by_role('link', name='매물 내리기')).to_have_attribute('href','#properties')
        expect(first.get_by_text('약속:', exact=False)).to_have_count(0)
        broker_snap('declined')
        self.assertEqual(page.evaluate('window.calls.map(([name,a])=>[name,a.p_revision,a.p_day,a.p_time,a.p_reason])'),
                         [['pf_admin_update_visit', 0, days[1], 'afternoon', None],
                          ['pf_admin_update_visit', 1, None, None, 'traded']])
        review = page.locator('[data-admin-today-tidy]').get_by_text('전화번호를 지울지 확인할 집 보기 요청 1건', exact=True)
        page.evaluate("location.hash = '#dashboard'")
        if modern:
            page.locator('[data-admin-today-tidy] > summary').click()
            expect(review).to_be_visible()
        else:
            expect(page.locator('[data-admin-today]').get_by_text('집 보기', exact=True)).to_be_visible()
            expect(review).to_be_hidden()
        page.evaluate("location.hash = '#seek-requests'")
        expect(first.get_by_text('이번엔 어려워요: 이미 거래됐어요')).to_be_visible()
        open_forget = first.get_by_role('button', name='전화번호 지우기')
        if not modern:
            expect(open_forget).to_have_count(0)
            return
        expect(first.get_by_text('30일이 지났습니다. 필요 없으면 전화번호를 지워 주세요.')).to_be_visible()
        erase = first.get_by_role('button', name='지우기', exact=True)
        keep = first.get_by_role('button', name='그대로 두기')
        expect(erase).to_be_hidden()
        open_forget.click()
        expect(first.get_by_text('지우면 되돌릴 수 없습니다. 이 손님의 전화번호를 지울까요?')).to_be_visible()
        expect(keep).to_be_focused()
        broker_snap('forget-confirm')
        keep.press('Enter')
        expect(open_forget).to_be_focused()
        expect(erase).to_be_hidden()
        self.assertEqual(page.evaluate('window.calls.length'), 2)
        open_forget.click()
        erase.click()
        expect(section.get_by_role('article')).to_have_count(1)
        expect(section.get_by_text('전화번호를 지웠습니다.')).to_be_visible()
        self.assertEqual(page.evaluate('window.calls.at(-1)'), ['pf_admin_forget_visit', {'p_id': AD, 'p_revision': 2}])
        page.evaluate("location.hash = '#dashboard'")
        expect(page.locator('[data-admin-today]').get_by_text('집 보기', exact=True)).to_be_visible()
        expect(review).to_be_hidden()

    def test_broker_at_390(self): self.run_at(390, lambda c,p: self.broker(c,p,390))
    def test_broker_at_1280(self): self.run_at(1280, lambda c,p: self.broker(c,p,1280))
    def test_broker_with_074_db(self): self.run_at(390, lambda c,p: self.broker(c,p,390,modern=False))
