"""Save-control sweep using Chromium and a synthetic RPC backend only."""
import os
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from tests.test_admin_help_browser import CHROME, PUBLIC, sync_playwright
from tests.test_admin_listing_paste_browser import BASE, expect

HTML = '''<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/css/admin-dashboard.css"><link rel="stylesheet" href="/css/admin-redesign.css">
<body class="admin-dashboard-shell"><button id="next">다른 매물로 이동</button><main id="view"></main></body></html>'''
MOUNT = r'''async action => {
  const [{mountAdminOwnerCheck},{mountAdminMessenger},{mountMessengerDrafts},{buildPublicationForm}] = await Promise.all(
    ['adminOwnerCheck','adminMessenger','adminMessengerDrafts','adminPublicationForm'].map(n=>import(`/js/${n}.mjs`)));
  const view = document.querySelector('#view');
  const drop = () => Object.assign(new Error('fixture disconnected'),{code:''});
  const audit = globalThis.audit = {calls:0,done:0,writes:0,reads:0,mode:'ok',active:action==='cancel',
    linked:action==='stop',draft:true,history:[],saved:0,refresh:0};
  const draft = {id:'draft-1',number:1,at:'2026-12-31',mine:true,texts_list:['가짜 초안'],paths:[],photos:0};
  const write = async apply => {
    audit.calls++;
    if (audit.failAfterWrite) audit.failRead = true;
    const {mode} = audit;
    if (mode==='slow') await new Promise(done=>setTimeout(done,2000));
    try {
      if (mode==='error') throw Object.assign(new Error('fixture rejected'),{code:'23514'});
      if (mode==='offline') throw drop();
      audit.writes++;
      const result = apply();
      if (mode==='drop') throw drop();
      return result;
    } finally {audit.done++;}
  };
  const read = value => {
    audit.reads++;
    if (audit.failRead) throw drop();
    return structuredClone(value);
  };
  const rpc = async (name,args) => {
    switch(name) {
      case 'pf_owner_check_enabled': return true;
      case 'pf_admin_owner_check_list': return read({listings:[{listing_id:'one',active:audit.active},{listing_id:'two',active:false}],tasks:[]});
      case 'pf_admin_owner_check_issue': return write(()=>{audit.active=true; return {id:'fixture-link',token:'a'.repeat(64)};});
      case 'pf_admin_owner_check_cancel': return write(()=>{const was=audit.active; audit.active=false; return was;});
      case 'pf_admin_messenger_drafts': return read(audit.draft ? [draft] : []);
      case 'pf_admin_messenger_draft_done': return write(()=>{const was=audit.draft; audit.draft=false; return was;});
      case 'admin_list_listing_verifications': return read(audit.history.filter(row=>row.listing_id===args.listing_id));
      case 'admin_record_listing_verification': return write(()=>{const id=`history-${audit.writes}`; audit.history.unshift({...args,id}); return id;});
      default: throw new Error(`Unexpected RPC ${name}`);
    }
  };
  const publication = id => buildPublicationForm({rpc:async (...args)=>{
    try {return {data:await rpc(...args)};} catch(error) {return {error};}
  }},{listingId:id,tier:'owner_listed',tx:'전세',onSaved:()=>{audit.saved++;view.replaceChildren('공개 완료');}});
  function addPublication(id,open) {
    const card = document.createElement('section'), detail = document.createElement('details');
    card.dataset.listingId = id; detail.open = open;
    const summary = document.createElement('summary'); summary.textContent = id === 'one' ? '첫 매물' : '두 번째 매물';
    detail.append(summary,publication(id)); card.append(detail); view.append(card);
  }
  const owner = mountAdminOwnerCheck({rpc,onChanged:()=>audit.refresh++});
  const openOwner = (id,active) => {const control=owner.linkButton({id},{active});view.append(control);control.click();};
  document.querySelector('#next').onclick = () => {
    location.hash='next'; view.replaceChildren();
    if (['issue','cancel'].includes(action)) openOwner('two',false);
    else if (action==='publish') view.append(publication('two'));
    else view.innerHTML='<label>다른 화면 초안 <input name="next"></label>';
  };
  if (['issue','cancel'].includes(action)) openOwner('one',audit.active);
  else if (['code','stop'].includes(action)) {
    view.innerHTML='<section><p data-messenger-status role="status"></p><div data-messenger-actions></div></section>';
    await mountAdminMessenger(view.firstChild,{bot:'fixture_bot',ready:async()=>true,call:async name=>{
      if (name==='status') return read(audit.linked ? {channel:'telegram'} : {});
      return write(()=> name==='code' ? {code:'a'.repeat(64)} : (audit.linked=false,{}));
    }});
  } else if (action==='publish') view.append(publication('one'));
  else if (action==='publish-panes') {addPublication('one',true); addPublication('two',false);}
  else {
    const drafts = mountMessengerDrafts(view,{rpc,download:async()=>new Blob(),onChanged:()=>audit.refresh++,onOpen:async (row,text)=>{
      // The editor's listing write is outside this module; test its draft completion call separately.
      const editor = document.createElement('form');
      editor.innerHTML='<label>가짜 매물 글 <input name="draft"></label><button>초안 처리 저장</button><p role="status"></p>';
      editor.elements.draft.value=text;
      editor.onsubmit=async e=>{e.preventDefault(); if(editor.querySelector('button').disabled)return;
        editor.querySelector('button').disabled=true;
        try {await drafts.markUsed(row.id,'listing-from-draft');editor.querySelector('p').textContent='초안 처리 완료';}
        catch {editor.querySelector('p').textContent='초안 처리 결과를 확인하지 못했습니다.';}
        finally {editor.querySelector('button').disabled=false;}
      };
      document.body.append(editor);
      document.querySelector('#next').addEventListener('click',()=>editor.remove(),{once:true});
    }});
    await drafts.refresh();
  }
  Object.assign(audit,{calls:0,writes:0,done:0,reads:0,refresh:0});
}'''

CASES = {
    'issue': '링크 만들기', 'cancel': '링크 취소', 'code': '내 텔레그램 연결', 'stop': '연결 끊기',
    'draft-use': '초안 처리 저장', 'draft-drop': '목록에서 빼기', 'publish': '잠실살이에 올리기',
}
VALUES = dict(location='서울 송파구 잠실동 40', area='84', use='공동주택', floor='5', total_floors='20',
              rooms='3', baths='2', direction='남향', direction_basis='거실', approved_on='2008-01-01',
              parking='1', move_in='즉시', deposit='50000', fee='0', fee_basis='관리비 없음',
              authority='집주인', requested_on='2026-12-31', advertising_terms='시험 글')


def serve(route):
    url = route.request.url
    if not url.startswith(f'{BASE}/'):
        return route.abort()
    path = urlsplit(url).path
    if path == '/owner-save-fixture.html':
        return route.fulfill(content_type='text/html', body=HTML)
    asset = PUBLIC / path.lstrip('/')
    mime = {'.mjs': 'text/javascript', '.css': 'text/css'}
    if asset.suffix in mime and asset.resolve().is_relative_to(PUBLIC) and asset.is_file():
        return route.fulfill(path=asset, content_type=mime[asset.suffix])
    return route.abort()


@unittest.skipUnless(sync_playwright and Path(CHROME).is_file(), 'Chromium required')
class OwnerSaveBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(executable_path=CHROME, args=['--no-sandbox', '--disable-dev-shm-usage'])
        cls.addClassCleanup(cls.browser.close)

    def test_publication_keeps_other_open_card(self):
        for width in (390, 1280):
            with self.subTest(width=width), self.browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block') as ctx:
                ctx.route('**/*', serve)
                page = ctx.new_page()
                page.goto(f'{BASE}/owner-save-fixture.html')
                page.evaluate(MOUNT, 'publish-panes')
                first = page.locator('[data-listing-id=one]')
                self.fill_publication(first)
                page.evaluate('audit.mode = "slow"')
                first.get_by_role('button', name='잠실살이에 올리기').click()
                page.wait_for_function('audit.calls === 1')
                page.get_by_text('두 번째 매물', exact=True).click()
                other = page.locator('[data-listing-id=two] [name=advertising_terms]')
                other.fill('다른 매물에 적은 글')
                page.wait_for_function('audit.done === 1')
                expect(first.get_by_role('status')).to_have_text('잠실살이에 올렸습니다.', timeout=1500)
                expect(other).to_have_value('다른 매물에 적은 글')

    @staticmethod
    def fill_publication(container):
        for key, value in VALUES.items():
            container.locator(f'[name={key}]').fill(value)
        container.locator('[name=intake_channel]').select_option('전화')
        container.locator('[name=office_verified]').check()

    def test_save_controls(self):
        for width in (390, 1280):
            for action, label in CASES.items():
                for scenario in os.environ.get('OWNER_SCENARIOS', 'double,rejected,drop,offline,drop-read,offline-read,late').split(','):
                    if action not in os.environ.get('OWNER_ACTIONS', ','.join(CASES)).split(','):
                        continue
                    with self.subTest(width=width, action=action, scenario=scenario):
                        with self.browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block') as ctx:
                            ctx.route('**/*', serve)
                            page = ctx.new_page()
                            errors = []
                            page.on('pageerror', lambda error: errors.append(str(error)))
                            page.on('dialog', lambda dialog: dialog.accept())
                            page.set_default_timeout(3000)
                            page.goto(f'{BASE}/owner-save-fixture.html')
                            page.evaluate(MOUNT, action)
                            self.exercise(page, width, action, label, scenario)
                            self.assertEqual(errors, [])

    def exercise(self, page, width, action, label, scenario):
        draft = None
        if action == 'publish':
            self.fill_publication(page)
            draft = page.locator('[name=advertising_terms]')
        elif action == 'draft-use':
            page.get_by_role('button', name='이 내용으로 매물 쓰기').click()
            draft = page.locator('[name=draft]')
        elif action == 'draft-drop':
            draft = page.get_by_text('가짜 초안', exact=True)
        save = page.get_by_role('button', name=label, exact=True)
        value = (draft.inner_text() if action == 'draft-drop' else draft.input_value()) if draft is not None else None
        # Block reads after the write starts: the publication form may first read a baseline.
        mode = {'double':'slow', 'late':'slow', 'rejected':'error'}.get(scenario, scenario.split('-')[0])
        page.evaluate('([mode,fail])=>Object.assign(audit,{mode,failRead:false,failAfterWrite:fail})', [mode, scenario.endswith('-read')])
        if scenario == 'double':
            save.dblclick()
            if draft is not None and action != 'draft-drop':
                draft.press('Enter')
        else:
            save.click()
        page.wait_for_function('audit.calls >= 1')
        next_draft = None
        if scenario == 'late':
            if action in ('issue','cancel'):
                page.get_by_role('button', name='닫기').click()
            page.locator('#next').click()
            if action not in ('issue','cancel'):
                next_draft = page.locator('[name=advertising_terms]' if action == 'publish' else '[name=next]')
                next_draft.fill('다른 화면에 적은 글')
        page.wait_for_function('audit.done >= 1')
        page.wait_for_timeout(100)
        before = page.evaluate('({calls:audit.calls,writes:audit.writes,reads:audit.reads, refresh:audit.refresh, saved:audit.saved})')
        status = page.locator('[role=status]:visible').all_inner_texts()
        kept = (draft.count() > 0 and (draft.inner_text() if action == 'draft-drop' else draft.input_value()) == value) if draft is not None else None
        retry = False
        if scenario not in ('double','late') and save.is_visible() and save.is_enabled():
            if scenario.endswith('-read') and action != 'draft-use' and not os.environ.get('OWNER_BASELINE'):
                save.click()
                self.assertEqual(page.evaluate('audit.calls'), 1)
                expect(save).to_be_enabled()
            page.evaluate('Object.assign(audit,{mode:"ok",failRead:false,failAfterWrite:false})')
            save.click()
            retry = True
            page.wait_for_timeout(100)
        after = page.evaluate('({calls:audit.calls,writes:audit.writes,reads:audit.reads, refresh:audit.refresh, saved:audit.saved})')
        stayed = (next_draft.count() > 0 and next_draft.input_value() == '다른 화면에 적은 글') if next_draft is not None else page.evaluate('location.hash==="#next" && !!document.querySelector("dialog[open]")') if scenario=='late' else None
        print('SAVE', width, action, scenario, before, status, 'kept', kept, 'retry', retry, after, 'stayed', stayed, flush=True)
        if os.environ.get('OWNER_BASELINE'):
            return
        self.assertEqual(before['calls'], 1)
        if scenario == 'late':
            self.assertTrue(stayed)
        if scenario == 'rejected' and draft is not None:
            self.assertTrue(kept)
        if scenario in ('rejected','offline','offline-read'):
            self.assertEqual(after['writes'], 1)
        if scenario in ('drop','drop-read') and action not in ('issue','code','draft-use'):
            self.assertEqual(after['calls'], 1)
        if scenario in ('drop','drop-read','offline','offline-read') and action != 'draft-use':
            self.assertGreater(before['reads'], int(action == 'publish'))
        if scenario not in ('late',) and action == 'publish':
            self.assertEqual(page.evaluate('audit.history.length'), 1)
            self.assertEqual(after['saved'], 1)
        if scenario in ('drop','drop-read') and action in ('issue','code'):
            self.assertTrue(retry)
