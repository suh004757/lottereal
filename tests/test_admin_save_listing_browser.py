"""Save checks against synthetic data only; abort all external requests."""
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from tests.test_admin_listing_paste_browser import BASE, PUBLIC, expect, sync_playwright

FIXTURE = Path(__file__).with_name('listing_dashboard_fixture.mjs')
BACKEND = '''
const save = globalThis.saveFixture ??= {periods:[],calls:[],mode:'ok',delay:0};
const {periods} = save;
async function write(kind, apply) {
  save.calls.push(kind);
  const {mode,delay} = save;
  if (delay) await new Promise(resolve => setTimeout(resolve,delay));
  if (mode === 'error') return {error:{code:'23514',message:'fake server rejection'}};
  if (mode === 'offline') throw new TypeError('fake request never arrived');
  const data = apply();
  if (mode === 'lost') throw new TypeError('fake response lost after write');
  return {data};
}
const from = client.from.bind(client);
client.from = table => table !== 'listing_unavailable_periods' ? from(table) : {
  select: () => save.readError ? {eq: () => ({order: () => ({error:{code:'08006'}})})} : query(periods),
  insert: row => write('add',() => {periods.push({...row,id:crypto.randomUUID()});}),
  delete: () => ({eq: (_,id) => write('remove',() => {
    const index = periods.findIndex(row => row.id === id);
    if (index >= 0) periods.splice(index,1);
  })}),
};
const oldRpc = client.rpc.bind(client);
const pastAds = save.pastAds ??= [{id:'example',hidden:false,visibility_version:'v1',candidates:[{
  id:'example-ad',dong:'삼전동',lot:'1',deal_type:'매매',advertised_on:'2026-12-01'
}]}];
client.rpc = (name,args) => {
  if (name === 'pf_admin_past_ads') return {data:structuredClone(pastAds)};
  if (name === 'pf_admin_set_past_ad_hidden') return write(args.p_hidden ? 'past hide' : 'past show',() => {
    pastAds[0].hidden = args.p_hidden;
    pastAds[0].visibility_version += '-next';
    return true;
  });
  if (name === 'pf_admin_listing_note_add') return write('note add',() => {
    notes.rows.unshift({id:crypto.randomUUID(),listing_id:args.p_listing,body:args.p_body,at:new Date().toISOString(),mine:true});
    return true;
  });
  if (name === 'pf_admin_listing_note_hide') return write('note hide',() => {
    notes.rows = notes.rows.filter(row => row.id !== args.p_note);
    return true;
  });
  if (name === 'pf_admin_listing_notes' && save.readError) return {error:{code:'08006'}};
  return oldRpc(name,args);
};
'''


def serve(route):
    url = route.request.url
    path = urlsplit(url).path
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    if path == '/js/services/authService.js':
        return route.fulfill(content_type='text/javascript', body="export * from '../config/supabaseConfig.js';")
    if path == '/js/config/supabaseConfig.js':
        return route.fulfill(content_type='text/javascript',body=FIXTURE.read_text() + BACKEND)
    asset = PUBLIC / path.lstrip('/')
    if asset.is_file() and asset.resolve().is_relative_to(PUBLIC):
        return route.fulfill(path=asset,content_type={'.js':'text/javascript','.mjs':'text/javascript',
                             '.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css'}.get(asset.suffix))
    return route.abort()


@unittest.skipUnless(sync_playwright, 'Playwright is required')
class SaveListingBrowserTests(unittest.TestCase):
    def setUp(self):
        with_runtime = sync_playwright().start()
        self.addCleanup(with_runtime.stop)
        executable = os.environ.get('LOTTEREAL_E2E_CHROME')
        if not Path(executable or with_runtime.chromium.executable_path).is_file():
            self.skipTest('Chromium is required')
        self.browser = with_runtime.chromium.launch(executable_path=executable,args=['--no-sandbox'])
        self.addCleanup(self.browser.close)

    def page(self, context, section='properties'):
        context.route('**/*',serve)
        context.add_init_script('''globalThis.sharedListingFixture = {rows:['09','10'].map((id,i) => ({
          id:`00000000-0000-4000-8000-0000000000${id}`,title:`예시 사옥 ${i+1}`,
          address:'서울 송파구 삼전동 1',property_type:'매매',price:50000,currency:'KRW',images:[],
          closed_at:null,admin_deleted_at:null,last_verified_at:new Date().toISOString()}))};''')
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('dialog',lambda dialog: dialog.accept())

        page.goto(f'{BASE}/admin/dashboard.html#{section}')
        page.keyboard.press('Escape')
        if section == 'properties':
            page.get_by_role('tab',name='롯데부동산 사옥').click()
        return page

    def mode(self, page, mode='ok', delay=0):
        page.evaluate('([mode,delay]) => Object.assign(saveFixture,{mode,delay,calls:[]})',[mode,delay])

    def presses(self, button):
        # Real repeated input. The first click may synchronously disable the button.
        button.dblclick()

    def test_availability_add_and_remove(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                cards = page.locator('[data-admin-listings] > li')
                def open_schedule(name):
                    card = cards.filter(has_text=name)
                    card.get_by_text('더보기',exact=True).click()
                    card.get_by_role('button',name='입주 일정').click()
                open_schedule('예시 사옥 1')
                panel = page.locator('#availabilityPanel')
                form = panel.locator('form')
                start = form.locator('[name=startsOn]')
                end = form.locator('[name=endsOn]')
                submit = form.locator('[type=submit]')
                message = panel.locator('#availabilityMessage')
                close = panel.locator('#closeAvailabilityPanel')
                delete = panel.get_by_role('button',name='삭제',exact=True)
                def fill(first='2027-03-01',last='2027-03-03'):
                    start.fill(first)
                    end.fill(last)
                fill()
                self.mode(page,'error',2000)
                submit.scroll_into_view_if_needed()
                self.presses(submit)
                end.press('Enter')
                expect(message).to_contain_text('다시 시도')
                expect(start).to_have_value('2027-03-01')
                expect(end).to_have_value('2027-03-03')
                self.assertEqual(page.evaluate('saveFixture.calls'),['add'])
                self.mode(page,'lost')
                submit.click()
                expect(delete).to_have_count(1)
                expect(message).to_contain_text('기간을 추가했습니다')
                expect(start).to_have_value('')
                self.assertEqual(page.evaluate('saveFixture.calls'),['add'])
                self.assertEqual(page.evaluate('saveFixture.periods.length'),1)

                self.mode(page,'error',2000)
                delete.scroll_into_view_if_needed()
                self.presses(delete)
                expect(message).to_contain_text('다시 시도')
                expect(delete).to_have_count(1)
                self.assertEqual(page.evaluate('saveFixture.calls'),['remove'])
                self.mode(page,'lost')
                delete.click()
                expect(delete).to_have_count(0)
                expect(message).to_contain_text('기간을 삭제했습니다')
                self.assertEqual(page.evaluate('saveFixture.calls'),['remove'])

                fill()
                self.mode(page,delay=2000)
                submit.click()
                page.wait_for_function('() => saveFixture.calls.length === 1')
                close.click()
                open_schedule('예시 사옥 2')
                fill('2027-04-01','2027-04-03')
                page.wait_for_function('() => saveFixture.periods.length === 1')
                expect(panel.locator('#availabilityTitle')).to_contain_text('예시 사옥 2')
                expect(start).to_have_value('2027-04-01')
                expect(end).to_have_value('2027-04-03')
                expect(message).to_be_hidden()
                expect(delete).to_have_count(0)
                close.click()
                open_schedule('예시 사옥 1')
                expect(delete).to_have_count(1)
                self.mode(page,delay=2000)
                delete.click()
                page.wait_for_function('() => saveFixture.calls.length === 1')
                close.click()
                open_schedule('예시 사옥 2')
                page.wait_for_function('() => saveFixture.periods.length === 0')
                expect(message).to_be_hidden()
                expect(delete).to_have_count(0)
                fill('2027-04-01','2027-04-03')
                self.mode(page,'lost')
                page.evaluate('saveFixture.readError = true')
                submit.click()
                expect(message).to_contain_text('저장됐는지 확인하지 못했습니다')
                expect(start).to_have_value('2027-04-01')
                page.evaluate('saveFixture.readError = false')
                submit.click()
                expect(delete).to_have_count(1)
                expect(message).to_contain_text('기간을 추가했습니다')
                self.assertEqual(page.evaluate('saveFixture.calls'),['add'])

                # Nothing arrived and nothing could be read: the same dates must still be savable afterwards.
                fill('2027-05-01','2027-05-03')
                self.mode(page,'offline')
                page.evaluate('saveFixture.readError = true')
                submit.click()
                expect(message).to_contain_text('저장됐는지 확인하지 못했습니다')
                page.evaluate("Object.assign(saveFixture,{readError:false,mode:'ok'})")
                submit.click()
                expect(delete).to_have_count(2)
                self.assertEqual(page.evaluate('saveFixture.calls'),['add','add'])
                fill('2027-06-01','2027-06-03')
                self.mode(page,'offline')
                submit.click()
                expect(message).to_contain_text('추가하지 못했습니다')
                self.mode(page)
                submit.click()
                expect(delete).to_have_count(3)

    def test_note_add_and_hide(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context)
                cards = page.locator('[data-admin-listings] > li')
                first = cards.filter(has_text='예시 사옥 1').locator('.admin-listing-note')
                second = cards.filter(has_text='예시 사옥 2').locator('.admin-listing-note')
                first.click()
                dialog = page.get_by_role('dialog',name='우리끼리 메모')
                status = dialog.get_by_role('status')
                field = dialog.get_by_role('textbox',name='새 메모')
                submit = dialog.get_by_role('button',name='메모 저장')
                hide = dialog.get_by_role('button',name='지우기')
                close = dialog.get_by_role('button',name='닫기')
                field.fill('가짜 메모')
                self.mode(page,'error',2000)
                self.presses(submit)
                field.press('Enter')
                page.keyboard.press('Escape')
                expect(dialog).to_be_visible()
                expect(close).to_be_disabled()
                expect(status).to_contain_text('쓴 글은 그대로')
                expect(field).to_have_value('가짜 메모')
                self.assertEqual(page.evaluate('saveFixture.calls'),['note add'])
                self.mode(page,'lost')
                submit.click()
                expect(status).to_contain_text('목록에 있습니다')
                expect(field).to_have_value('')
                expect(hide).to_have_count(1)
                self.assertEqual(page.evaluate('saveFixture.calls'),['note add'])

                self.mode(page,'error',2000)
                self.presses(hide)
                page.keyboard.press('Escape')
                expect(dialog).to_be_visible()
                expect(close).to_be_disabled()
                expect(status).to_contain_text('다시 눌러')
                expect(hide).to_have_count(1)
                self.assertEqual(page.evaluate('saveFixture.calls'),['note hide'])
                self.mode(page,'lost')
                hide.click()
                expect(status).to_contain_text('메모를 지웠습니다')
                expect(hide).to_have_count(0)
                self.assertEqual(page.evaluate('saveFixture.calls'),['note hide'])
                close.click()
                second.click()
                expect(dialog.get_by_text('예시 사옥 2')).to_be_visible()
                expect(hide).to_have_count(0)
                field.fill('응답과 목록 조회가 모두 끊긴 예시')
                self.mode(page,'lost')
                page.evaluate('saveFixture.readError = true')
                submit.click()
                expect(status).to_contain_text('처리됐는지 확인하지 못했습니다')
                expect(field).to_have_value('응답과 목록 조회가 모두 끊긴 예시')
                submit.click()
                expect(status).to_contain_text('처리됐는지 확인하지 못했습니다')
                self.assertEqual(page.evaluate('saveFixture.calls'),['note add'])
                page.evaluate('saveFixture.readError = false')
                submit.click()
                expect(status).to_contain_text('다시 저장하지 않았습니다')
                expect(hide).to_have_count(1)
                self.assertEqual(page.evaluate('saveFixture.calls'),['note add'])

                # Nothing arrived: the same words must still be savable afterwards.
                field.fill('전송 자체가 끊긴 예시')
                self.mode(page,'offline')
                page.evaluate('saveFixture.readError = true')
                submit.click()
                expect(status).to_contain_text('처리됐는지 확인하지 못했습니다')
                page.evaluate("Object.assign(saveFixture,{readError:false,mode:'ok'})")
                submit.click()
                expect(hide).to_have_count(2)
                expect(field).to_have_value('')
                self.assertEqual(page.evaluate('saveFixture.calls'),['note add','note add'])

    def test_past_ad_hide_and_show(self):
        for width in (390,1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width':width,'height':900}) as context:
                page = self.page(context,'deals')
                section = page.locator('#deals-section')
                stage = section.locator('[data-deal-stage]')
                status = section.locator('[data-deal-status]')
                search = section.get_by_label('매물 검색')
                for button_name, next_view, kind, hidden in (
                    ('숨기기','숨긴 매물','past hide',True),
                    ('다시 보이기','보이는 매물','past show',False),
                ):
                    action = stage.get_by_role('button',name=button_name,exact=True)
                    search.fill('삼전동')
                    self.mode(page,'error',2000)
                    self.presses(action)
                    expect(status).to_contain_text('처리 결과를 확인하지 못했습니다')
                    expect(search).to_have_value('삼전동')
                    expect(action).to_be_enabled()
                    self.assertEqual(page.evaluate('saveFixture.calls'),[kind])
                    self.mode(page,'lost',2000)
                    action.click()
                    page.wait_for_function('() => saveFixture.calls.length === 1')
                    page.locator('.shared-admin-nav__area[data-area="properties"]').click()
                    listings = page.locator('#properties-section')
                    expect(listings.get_by_role('heading',name='우리 매물')).to_be_visible()
                    page.wait_for_function('(hidden) => saveFixture.pastAds[0].hidden === hidden',arg=hidden)
                    expect(section).to_be_hidden()
                    expect(listings.get_by_role('heading',name='우리 매물')).to_be_visible()
                    self.assertEqual(page.evaluate('saveFixture.calls'),[kind])
                    page.evaluate("location.hash = 'deals'")
                    expect(section.get_by_role('button',name=next_view,exact=True)).to_be_enabled()
                    section.get_by_role('button',name=next_view,exact=True).click()
                    expect(stage.locator('.deal-item')).to_have_count(1)
