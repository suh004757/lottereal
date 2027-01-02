"""Real administrator status buttons, with a synthetic backend and no network."""
import os
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC, expect, sync_playwright

FIXTURE = Path(__file__).with_name('listing_dashboard_fixture.mjs').read_text()
BACKEND = '''
const audit = globalThis.statusSaves = {calls:[],done:0,mode:'ok',delay:0,readError:false};
const drop = () => ({error:{message:'Failed to fetch'}});
async function write(action, apply) {
  audit.calls.push(action);
  const {mode,delay} = audit;
  if (delay) await new Promise(resolve => setTimeout(resolve,delay));
  audit.done++;
  if (mode === 'error') return {error:{code:'23514',message:'fixture rejected'}};
  if (mode === 'offline') return drop();
  apply();
  return mode === 'lost' ? drop() : {data:true};
}
const rpc = client.rpc.bind(client);
client.rpc = (name,args) => {
  const row = rows.find(row => row.id === args?.listing_id);
  if (name === 'admin_list_property_listings' && audit.readError) return {order:() => ({range:drop})};
  if (name === 'admin_set_listing_closed') return write(args.closed ? 'close' : 'reopen',() => {
    row.closed_at = args.closed ? new Date().toISOString() : null;
  });
  if (name === 'admin_confirm_listing_available') return write('confirm',() => {
    row.last_verified_at = new Date().toISOString();
  });
  return rpc(name,args);
};
'''
SUCCESS = {'close':'거래 완료로 바꿨습니다.', 'reopen':'다시 공개했습니다.', 'confirm':'거래 가능 여부를 확인했습니다.'}
SUCCESS['list_confirm'] = SUCCESS['confirm']


def serve(route):
    url = route.request.url
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    path = urlsplit(url).path
    if path == '/js/services/authService.js':
        return route.fulfill(content_type='text/javascript', body="export * from '../config/supabaseConfig.js';")
    if path == '/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript', body=FIXTURE + BACKEND)
    if path == '/js/config/appConfig.js':
        return route.fulfill(content_type='text/javascript', body="export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:location.origin};")
    asset = PUBLIC / path.lstrip('/')
    kinds = {'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8',
             '.json':'application/json','.css':'text/css'}
    if asset.suffix in kinds and asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
        return route.fulfill(path=asset, content_type=kinds[asset.suffix])
    return route.abort()


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class SaveStatusBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        executable = os.environ.get('LOTTEREAL_E2E_CHROME')
        if not Path(executable or runtime.chromium.executable_path).is_file():
            raise unittest.SkipTest('Chromium is required')
        cls.browser = runtime.chromium.launch(executable_path=executable,args=['--no-sandbox','--disable-dev-shm-usage'])
        cls.addClassCleanup(cls.browser.close)

    @staticmethod
    def card(page,n):
        return page.locator('[data-admin-listings] > li').filter(has_text=f'시험 사옥 {n}')

    @staticmethod
    def mode(page,mode='ok',delay=0,read_error=False):
        page.evaluate('([mode,delay,readError]) => Object.assign(statusSaves,{mode,delay,readError})', [mode,delay,read_error])

    def open(self, context, action):
        context.route('**/*',serve)
        context.add_init_script('''
          localStorage.setItem('lr-admin-guide-seen-v2','1');
          globalThis.sharedListingFixture = {rows:['09','10'].map((id,i) => ({
            id:`00000000-0000-4000-8000-0000000000${id}`,title:`시험 사옥 ${i+1}`,
            address:'서울 송파구 삼전동 1',property_type:'매매',price:50000,currency:'KRW',images:[],
            closed_at:i === 0 && REOPEN ? '2000-01-01T00:00:00Z' : null,
            admin_deleted_at:null,last_verified_at:'2000-01-01T00:00:00Z'}))};
        '''.replace('REOPEN',str(action=='reopen').lower()))
        page = context.new_page()
        page.set_default_timeout(6500)
        page.on('dialog',lambda d: d.accept())
        page.goto(f'{BASE}/admin/dashboard.html#properties',wait_until='domcontentloaded')
        tab = '거래 완료' if action=='reopen' else '롯데부동산 사옥'
        page.get_by_role('tab',name=tab).click()
        card = self.card(page,1)
        card.wait_for()
        form = page.locator('#unifiedListingEditor')
        if action=='confirm':
            self.edit(card)
            form.get_by_role('button',name='5. 확인',exact=True).click()
            button = form.locator('[data-editor-confirm]')
            message = form.locator('#propertyFormMessage')
        else:
            button = card.locator('[data-confirm]' if action=='list_confirm' else '[data-close]')
            if not button.is_visible():
                card.locator('summary').click()
            message = page.locator('[data-listing-list-status]')
        expect(button).to_be_enabled()
        return page,form,button,message

    @staticmethod
    def edit(card):
        button = card.locator('[data-edit]')
        if not button.is_visible():
            card.locator('summary').click()
        button.click()

    def exercise(self, width, action, scenario):
        with self.browser.new_context(viewport={'width':width,'height':900},service_workers='block') as context:
            page,form,button,message = self.open(context,action)
            count = lambda: page.evaluate('statusSaves.calls')
            operation = 'confirm' if action=='list_confirm' else action
            state = lambda: page.evaluate('k => listingFixture.rows[0][k]', 'last_verified_at' if operation=='confirm' else 'closed_at')
            before = state()
            draft = form.locator('[name=title]')
            draft_text = '시험 중에 적은 이름'
            if action=='confirm' and scenario in ('reject','offline','lost_read','offline_read'):
                form.locator('[data-listing-steps] button').nth(draft.evaluate("e=>Number(e.closest('[data-step]').dataset.step)")).click()
                draft.fill(draft_text)
                form.get_by_role('button',name='5. 확인',exact=True).click()
            if scenario=='slow':
                self.mode(page,delay=2000)
                button.dblclick()
                expect(message).to_have_text(SUCCESS[action])
                expected = [operation]
            elif scenario=='late':
                self.mode(page,delay=2000)
                button.click()
                page.wait_for_function('() => statusSaves.calls.length === 1')
                if action=='confirm':
                    page.keyboard.press('Escape')
                if action=='reopen':
                    page.get_by_role('tab',name='롯데부동산 사옥').click()
                other = self.card(page,2)
                self.edit(other)
                form.locator('[data-listing-steps] button').nth(draft.evaluate("e=>Number(e.closest('[data-step]').dataset.step)")).click()
                draft.fill('다음 매물에 적은 이름')
                current = other.element_handle()
                page.wait_for_function('() => statusSaves.done === 1')
                page.wait_for_timeout(250)
                expect(form).to_be_visible()
                expect(draft).to_have_value('다음 매물에 적은 이름')
                expect(form.locator('#propertyFormMessage')).not_to_contain_text(SUCCESS[action])
                self.assertTrue(current.evaluate('e => e.isConnected'))
                expected = [operation]
            elif scenario=='lost':
                self.mode(page,'lost')
                button.click()
                expect(message).to_have_text(SUCCESS[action])
                expected = [operation]
            else:
                mode = {'reject':'error','offline':'offline','lost_read':'lost','offline_read':'offline'}[scenario]
                self.mode(page,mode,read_error=scenario.endswith('_read'))
                button.click()
                expect(message).to_contain_text('확인하지 못했습니다' if scenario.endswith('_read') else '그대로인 것을 확인했습니다')
                if action=='confirm':
                    expect(draft).to_have_value(draft_text)
                expect(button).to_be_enabled()
                self.assertEqual(count(),[operation])
                if scenario!='lost_read':
                    self.assertEqual(state(),before)
                if action=='list_confirm' and scenario.endswith('_read'):
                    button.click()
                    expect(button).to_be_enabled()
                    self.assertEqual(count(),[operation])
                self.mode(page)
                button.click()
                expect(message).to_have_text(SUCCESS[action])
                expected = [operation] if scenario=='lost_read' else [operation,operation]
            self.assertEqual(count(),expected)
            self.assertNotEqual(state(),before)

    def test_status_buttons(self):
        for width in map(int,os.environ.get('STATUS_WIDTHS','390,1280').split(',')):
            for action in SUCCESS:
                if os.environ.get('STATUS_ACTION',action) != action:
                    continue
                for scenario in os.environ.get('STATUS_CASES','slow,reject,lost,offline,lost_read,offline_read,late').split(','):
                    with self.subTest(width=width,action=action,scenario=scenario):
                        self.exercise(width,action,scenario)
