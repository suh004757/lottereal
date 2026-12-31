"""Synthetic Chromium rehearsal for the unified admin listing editor.

This runs the repository's real admin HTML/CSS/modules. Authentication and the
Supabase boundary are replaced in-browser, and every request outside the local
fixture origin is aborted. It never contacts or writes a backend.

Selector contract expected from the integrated implementation:
* ``#unifiedListingEditor`` is the full-page editor container.
* ``#unifiedListingForm`` is its single save form.
* User-facing controls have Korean labels/roles; the harness intentionally does
  not depend on implementation-only classes.
If those two IDs change, adapt EDITOR_SELECTOR/FORM_SELECTOR below; all workflow
interaction should remain label/role based.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

ORIGIN = "https://admin-one-listing.invalid"
VIEWPORTS = (360, 390, 1280)
EDITOR_SELECTOR = "#unifiedListingEditor"
FORM_SELECTOR = "#unifiedListingForm"
CHROME_ARGS = ("--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter")
EDIT_ID = "00000000-0000-4000-8000-000000000001"
NEW_TITLES = {"매매": "합성 잠실 매매", "전세": "합성 신천 전세", "월세": "합성 송파 월세"}
MONEY = {
    "매매": {"price": 125000, "deposit": None, "monthly_rent": None, "legal": {"price": 125000}},
    "전세": {"price": 68000, "deposit": None, "monthly_rent": None, "legal": {"deposit": 68000}},
    "월세": {"price": 95, "deposit": 3000, "monthly_rent": 95, "legal": {"deposit": 3000, "rent": 95}},
}

APP_CONFIG = "export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert'};"

SDK = r"""
const NOW='2026-12-24T03:04:05.000Z';
const EDIT_ID='00000000-0000-4000-8000-000000000001';
const user={id:'11111111-1111-4111-8111-111111111111',email:'synthetic@example.invalid',app_metadata:{role:'admin'}};
const session={user};
const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
const ok=(data,count=null)=>({data,error:null,count});
const err=(message,code='SYNTHETIC')=>({data:null,error:{message,code},count:null});
const calls=[];
const control={insert:'ok',rpc:'ok',verificationRead:'ok',unlist:'ok',delay:0};
let serial=10;
const listings=[{
  id:EDIT_ID,title:'기존 잠실 전세',description:'최신 게시 기록을 채우는 합성 수정 자료',
  price:68000,deposit:68000,monthly_rent:null,currency:'KRW',address:'서울 송파구 잠실동 40',
  city:'서울',district:'송파구',property_type:'전세',images:[],contact_name:'합성 담당자',
  contact_phone:'0507-1402-5055',contact_email:'synthetic@example.invalid',
  created_at:'2026-12-20T01:02:03.000Z',last_verified_at:'2026-12-23T01:02:03.000Z',closed_at:null
}];
const verifications=[
 {id:'00000000-0000-4000-8000-000000000101',listing_id:EDIT_ID,tier:'owner_listed',transaction_type:'매매',intake_channel:'전화',listing_scope:'unknown',note:null,legal_display:{location:'오래된 주소',price:120000},verification_evidence:{authority:'오래된 기록'},tenant_method:null,verified_at:'2026-12-21T01:00:00.000Z'},
 {id:'00000000-0000-4000-8000-000000000102',listing_id:EDIT_ID,tier:'site_visit',transaction_type:'전세',intake_channel:'방문',listing_scope:'shared',note:null,legal_display:{location:'서울 송파구 잠실동 40',area:84.5,use:'공동주택',total_floors:35,floor:12,rooms:3,baths:2,direction:'남향',direction_basis:'거실 창 기준',approved_on:'2008-07-15',parking:1,move_in:'즉시',deposit:68000,fee:25,fee_basis:'정액 관리비'},verification_evidence:{authority:'소유자 본인 확인',requested_on:'2026-12-23',advertising_terms:'합성 광고 조건',visited_on:'2026-12-23',visitor:'합성 확인자',visit_scope:'내부 전체',visit_evidence:'fixture-photo',office_verified:true},tenant_method:null,verified_at:'2026-12-23T02:03:04.000Z'}
];
const tables={property_listings:listings,pf_public_listing_verifications_h1:verifications,inquiries:[],inquiry_comments:[],market_reports:[],pf_tenancies:[],pf_channel_monthly:[],fixture_requests:[]};
function record(kind,name,args={}){const row={seq:calls.length+1,kind,name,args:clone(args)};calls.push(row);return row;}
function newId(){return `00000000-0000-4000-8000-${String(serial++).padStart(12,'0')}`;}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function query(table){
 const s={op:'read',body:null,filters:[],orders:[],range:null,limit:null,single:false,maybe:false,head:false,wantCount:false,projection:'*',done:false,result:null};
 const run=async()=>{
  if(s.done)return s.result;s.done=true;if(control.delay)await sleep(control.delay);
  record('query',table,{op:s.op,body:s.body,filters:s.filters,projection:s.projection});
  if(table==='property_listings' && s.op==='read' && control.listRead==='fail')return s.result=err('synthetic listing read failure');
  let source=tables[table]||[]; if(table==='pf_public_listing_verifications_h1')source=[...new Map(source.map(v=>[v.listing_id,v])).values()].filter(v=>v.tier!=='withdrawn');
  let rows=source.filter(row=>s.filters.every(([op,key,value])=>op==='eq'?row[key]===value:op==='is'?row[key]===value:op==='in'?value.includes(row[key]):op==='gte'?String(row[key]||'')>=String(value):op==='gt'?String(row[key]||'')>String(value):true));
  if(s.op==='insert'){
    const bodies=Array.isArray(s.body)?s.body:[s.body];
    const made=bodies.map(body=>({id:body.id||newId(),created_at:NOW,last_verified_at:NOW,closed_at:null,...clone(body)}));
    if(control.insert==='fail'){s.result=err('synthetic listing insert failure');return s.result;}
    source.push(...made);rows=made;
    if(control.insert==='lost'){control.insert='ok';s.result=err('synthetic lost insert response','LOST_RESPONSE');return s.result;}
  } else if(s.op==='update') rows.forEach(row=>Object.assign(row,clone(s.body)));
  for(const [key,ascending] of [...s.orders].reverse())rows.sort((a,b)=>String(a[key]??'').localeCompare(String(b[key]??''))*(ascending?1:-1));
  const count=rows.length;if(s.range)rows=rows.slice(s.range[0],s.range[1]+1);if(Number.isInteger(s.limit))rows=rows.slice(0,s.limit);
  let data=s.head?null:clone(rows);if(s.single)data=data?.[0]??null;if(s.maybe)data=data?.[0]??null;
  s.result=ok(data,s.wantCount?count:null);return s.result;
 };
 const proxy=new Proxy({}, {get:(_,name)=>{
  if(name==='then')return (resolve,reject)=>run().then(resolve,reject);
  if(name==='select')return (projection='*',opts={})=>{s.projection=projection;s.wantCount=Boolean(opts.count);s.head=Boolean(opts.head);return proxy;};
  if(name==='insert'||name==='update')return body=>{s.op=name;s.body=clone(body);return proxy;};
  if(['eq','is','in','gte','gt'].includes(name))return (key,value)=>{s.filters.push([name,key,value]);return proxy;};
  if(name==='order')return (key,opts={})=>{s.orders.push([key,opts.ascending!==false]);return proxy;};
  if(name==='range')return (a,b)=>{s.range=[a,b];return proxy;};
  if(name==='limit')return n=>{s.limit=n;return proxy;};
  if(name==='single')return ()=>{s.single=true;return run();};
  if(name==='maybeSingle')return ()=>{s.maybe=true;return run();};
  if(name==='or')return ()=>proxy;
  return ()=>proxy;
 }});return proxy;
}
async function rpc(name,args={}){
 record('rpc',name,args);if(control.delay)await sleep(control.delay);
 if(name==='pf_admin_m1_ready'||name==='pf_h1_fields_ready')return ok(true);
 if(name==='admin_list_listing_verifications'){
   if(control.verificationRead==='fail')return err('synthetic verification read failure');
   return ok(clone(verifications.filter(v=>v.listing_id===args.listing_id).sort((a,b)=>b.verified_at.localeCompare(a.verified_at))));
 }
 if(name==='admin_record_listing_verification'){
   if(control.rpc==='fail')return err('synthetic publication failure');
   const row={id:newId(),verified_at:NOW,...clone(args)};verifications.push(row);
   if(control.rpc==='lost'){control.rpc='ok';return err('synthetic lost publication response','LOST_RESPONSE');}
   return ok(row.id);
 }
 if(name==='admin_unlist_from_platform'){
   if(control.unlist==='fail')return err('synthetic unlist failure');
   const row={id:newId(),listing_id:args.listing_id,tier:'withdrawn',transaction_type:null,legal_display:{},verified_at:NOW};verifications.push(row);return ok(true);
 }
 if(name==='admin_set_listing_closed'){
   const row=listings.find(x=>x.id===args.listing_id);if(row)row.closed_at=args.closed?NOW:null;return ok(clone(row));
 }
 if(name==='admin_confirm_listing_available'){const row=listings.find(x=>x.id===args.listing_id);if(row)row.last_verified_at=NOW;return ok(clone(row));}
 if(name==='admin_set_listing_deleted'){
   const row=listings.find(x=>x.id===args.p_listing_id);
   if(!row || !Object.hasOwn(row,'admin_deleted_at'))return err('fixture archive unavailable');
   if(control.archive==='fail')return err('fixture archive rejected');
   if(args.p_deleted && !row.admin_deleted_at){row.previous_closed_at=row.closed_at;row.closed_at ||= NOW;row.admin_deleted_at=NOW;}
   else if(!args.p_deleted && row.admin_deleted_at){row.admin_deleted_at=null;row.closed_at=row.previous_closed_at;}
   return control.archive==='lost' ? err('fixture archive response lost') : ok(args.p_deleted);
 }
 if(name==='admin_count_new_intake_items')return ok(0);
 if(name==='pf_admin_link_listing_request')return control.link==='fail' ? err('synthetic request link failure') : ok(true);
 if(['admin_member_listing_queue','admin_list_offices','admin_list_intake_items'].includes(name))return ok([]);
 return ok([]);
}
const auth={getUser:async()=>ok({user}),getSession:async()=>ok({session}),refreshSession:async()=>ok({session}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>ok(null)};
const storage={from:()=>({upload:async path=>ok({path}),getPublicUrl:path=>({data:{publicUrl:`${location.origin}/storage/${path}`}})})};
const client={auth,storage,from:table=>query(table),rpc:(name,args={},options={})=>{
 if(name==='admin_list_property_listings'){record('rpc',name,args);return query('property_listings');}
 if(name==='admin_list_listing_requests')return options.head ? Promise.resolve(ok(null,tables.fixture_requests.length)) : query('fixture_requests');
 return rpc(name,args);
}};
globalThis.__oneListingFixture={
 calls,listings,verifications,control,requests:tables.fixture_requests,
 set(next={}){Object.assign(control,next);},
 clearCalls(){calls.splice(0);},
 summary(){return clone({calls,listings,verifications,control});}
};
globalThis.supabase={createClient:()=>client};
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True, help="Integrated repository/worktree to exercise")
    parser.add_argument("--chromium", type=Path, required=True, help="Chromium/Chrome executable")
    parser.add_argument("--out", type=Path, required=True, help="PNG and manifest output directory")
    parser.add_argument("--phase", choices=("all", "functional", "visual"), default="all")
    parser.add_argument("--width", type=int, choices=VIEWPORTS, action="append", help="Only run the chosen visual widths")
    return parser.parse_args()


def serve(route, public: Path, blocked: list[str]) -> None:
    url = urlsplit(route.request.url)
    if url.scheme == 'https' and url.netloc in {'fonts.googleapis.com', 'fonts.gstatic.com'}:
        route.continue_()
        return
    if (url.scheme, url.netloc) != ("https", urlsplit(ORIGIN).netloc) or route.request.method != "GET":
        blocked.append(route.request.url)
        route.abort()
        return
    path = (public / url.path.lstrip("/")).resolve()
    if url.path == "/js/vendor/supabase-2.45.4.min.js":
        route.fulfill(content_type="application/javascript", body=SDK)
    elif url.path == "/js/config/appConfig.js":
        route.fulfill(content_type="application/javascript", body=APP_CONFIG)
    elif path.is_relative_to(public) and path.is_file():
        mime = "application/javascript" if path.suffix in {".js", ".mjs"} else mimetypes.guess_type(path)[0]
        route.fulfill(path=str(path), content_type=mime)
    else:
        route.fulfill(status=404, body="fixture route not found")


def new_page(browser, public: Path, width: int):
    page = browser.new_page(viewport={"width": width, "height": 900})
    page.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2', '1')")
    blocked: list[str] = []
    errors: list[str] = []
    page.route("**/*", lambda route: serve(route, public, blocked))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("pageerror", lambda error: print(f"Fixture page error: {error.stack}", flush=True))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(f"{ORIGIN}/admin/dashboard.html?synthetic=1#properties", wait_until="domcontentloaded")
    page.get_by_role("heading", name="우리 매물", exact=True).wait_for(timeout=15_000)
    return page, blocked, errors


def open_new_editor(page) -> None:
    page.locator(".shared-admin-nav__add").click()
    try:
        page.locator(EDITOR_SELECTOR).wait_for(state="visible", timeout=3_000)
        page.locator(FORM_SELECTOR).wait_for(state="visible", timeout=3_000)
    except Exception as exc:
        raise AssertionError(
            "unified editor contract missing after clicking 매물 올리기: expected visible "
            f"{EDITOR_SELECTOR} and {FORM_SELECTOR}. Adapt only these documented mount selectors if the implementation renamed them."
        ) from exc


def visible_label(form, pattern: str, *, exact: bool = False):
    locator = form.get_by_label(re.compile(pattern) if not exact else pattern, exact=exact)
    for index in range(locator.count()):
        item = locator.nth(index)
        if item.is_visible() and item.evaluate("node => node.matches('input:not([type=radio]),select,textarea')"):
            return item
    raise AssertionError(f"visible Korean-labelled control not found: /{pattern}/")


def visible_label_count(form, pattern: str) -> int:
    locator = form.get_by_label(re.compile(pattern))
    return sum(locator.nth(index).is_visible() and locator.nth(index).evaluate("node => node.matches('input:not([type=radio]),select,textarea')") for index in range(locator.count()))


def choose_destination(form, destination: str) -> None:
    choose_step(form, 5)
    form.locator('label:has([name="listingChannel"])').filter(has_text=re.compile(rf"^\s*{destination}")).locator("input").check()


def assert_conditional_fields(form, destination: str, transaction: str) -> None:
    monthly = visible_label_count(form, r"월.*(차임|임대료|세)")
    deposit = visible_label_count(form, r"전세금|보증금")
    sale = visible_label_count(form, r"매매가|^가격")
    if transaction == "매매":
        assert sale >= 1 and deposit == 0 and monthly == 0, f"wrong 매매 amount controls: sale={sale}, deposit={deposit}, monthly={monthly}"
    elif transaction == "전세":
        assert sale + deposit == 1 and monthly == 0, f"wrong 전세 amount controls: deposit={deposit}, monthly={monthly}"
    else:
        assert deposit >= 1 and monthly >= 1, f"wrong 월세 amount controls: deposit={deposit}, monthly={monthly}"
    if destination == "롯데부동산":
        assert visible_label_count(form, r"전용면적|의뢰자 권한|광고 조건") == 0, "Jamsilsari-only controls are visible for 롯데부동산"


def select_transaction(form, transaction: str) -> None:
    choose_step(form, 3)
    form.get_by_role("radiogroup", name="어떤 거래인가요?").get_by_role("radio", name=transaction, exact=True).check()


def pick(form, group: str, choice: str, value: str | None = None) -> None:
    """Press one of the large choices; '직접 적기' opens the field underneath."""
    if form.get_by_role("radiogroup", name=group, exact=True).is_visible():
        form.get_by_role("radiogroup", name=group, exact=True).get_by_role("radio", name=choice, exact=True).check()
        if value is not None:
            set_if_visible(form, rf"^{group}", value)
    elif value is not None:  # Without preset sizes the field is shown directly.
        set_if_visible(form, rf"^{group}", value)


def pick_all(form, step: int) -> None:
    if step == 2:
        pick(form, "전용면적", "직접 적기", "84.5")
        for group, choice in (("방 수", "3"), ("욕실 수", "2"), ("방향", "남향"), ("언제 들어올 수 있나요?", "즉시"), ("주차대수는 어떤 기준인가요?", "세대당")):
            pick(form, group, choice)
    if step == 3:
        pick(form, "관리비는 어떻게 내나요?", "정액 관리비")
    if step == 5:
        for name, value in (("confirmation_source", "owner"), ("confirmation_visited", "yes"), ("intake_channel", "전화"), ("advertising_choice", "as_listed")):
            radio = form.locator(f'[name="{name}"][value="{value}"]')
            if radio.is_visible():
                radio.check()


def choose_step(form, step: int) -> None:
    form.locator('[data-listing-steps] button').nth(step - 1).click()


def set_if_visible(form, label_pattern: str, value: str) -> bool:
    try:
        field = visible_label(form, label_pattern)
    except AssertionError:
        return False
    tag = field.evaluate("node => node.tagName")
    kind = field.get_attribute("type") or ""
    if tag == "SELECT":
        options = field.locator("option").evaluate_all("nodes => nodes.map(n => ({value:n.value,label:n.textContent.trim()})).filter(x => x.value)")
        if not options:
            return False
        match = next((item for item in options if value in item["label"] or value == item["value"]), options[0])
        field.select_option(match["value"])
    elif kind == "checkbox":
        field.check()
    elif kind not in {"radio", "file"}:
        field.fill(value)
    else:
        return False
    return True


def fill_editor(page, destination: str, transaction: str, *, title: str | None = None) -> None:
    form = page.locator(FORM_SELECTOR)
    choose_destination(form, destination)
    select_transaction(form, transaction)
    assert_conditional_fields(form, destination, transaction)
    title = title or NEW_TITLES[transaction]
    values = [
        (r"매물 (이름|제목)", title), (r"주소|소재지", "서울 송파구 잠실동 40"),
        (r"매매가|^가격|전세금", str(MONEY[transaction]["price"])), (r"전세금", "68000"),
        (r"보증금", "3000" if transaction == "월세" else "68000"), (r"월.*(차임|임대료|세)", "95"),
        (r"전용면적", "84.5"), (r"용도", "공동주택"), (r"총층", "35"), (r"^해당 층", "12"),
        (r"방 수", "3"), (r"욕실", "2"), (r"방향 기준", "거실 창 기준"), (r"방향(?! 기준)", "남향"),
        (r"사용승인일", "2008-07-15"), (r"주차대수", "1"), (r"입주", "즉시"),
        (r"관리비 부과", "정액 관리비"), (r"^관리비\(만원\)", "8"),
        (r"의뢰자 권한", "소유자 본인 확인"), (r"연락받은 날", "2026-12-24"),
        (r"광고 조건", "합성 광고 조건"), (r"방문일", "2026-12-23"),
        (r"방문자", "합성 확인자"), (r"확인 범위", "내부 전체"), (r"사진.*참조|점검 메모", "fixture-photo"),
        (r"설명", "운영 자료가 아닌 합성 브라우저 리허설 매물입니다."),
    ]
    for step in (2, 3, 4, 5):
        choose_step(form, step)
        if step == 5:
            choose_destination(form, destination)
        pick_all(form, step)
        for pattern, value in values:
            set_if_visible(form, pattern, value)
        # Required selects/checkboxes are explicit user decisions, never defaults.
        for select in form.locator("select:visible").all():
            if not select.input_value() and select.get_attribute("name") != "floor_band":
                options = select.locator("option").evaluate_all("nodes => nodes.map(n => n.value).filter(Boolean)")
                if options:
                    select.select_option(options[0])
        for checkbox in form.locator('input[type="checkbox"]:visible').all():
            if checkbox.is_enabled():
                checkbox.check()
    form.dispatch_event("input")
    form.dispatch_event("change")


def submit_button(form):
    choose_step(form, 5)
    button = form.get_by_role("button", name=re.compile("(롯데부동산에 올리기|잠실살이에 올리기|수정한 내용 저장)"))
    assert button.count() == 1, f"expected exactly one workflow save button, got {button.count()}"
    return button


def capture(page, path: Path) -> dict:
    page.evaluate("document.fonts.ready")
    assert page.locator(".admin-listing-scroll").evaluate("n => !n.nextElementSibling.offsetParent || n.getBoundingClientRect().bottom <= n.nextElementSibling.getBoundingClientRect().top + 1")
    # The dashboard uses nested scroll panes. Unclip them only for full-length captures.
    page.evaluate("""() => {
      const e=document.querySelector('#unifiedListingEditor');
      e.style.position='static'; e.firstElementChild.style.height='auto';
      Object.assign(e.querySelector('form').style,{display:'block',height:'auto',maxHeight:'none'});
      Object.assign(e.querySelector('.admin-listing-scroll').style,{overflow:'visible',height:'auto',maxHeight:'none',flex:'none'});
      e.querySelector('.admin-listing-editor__footer').style.position='static';
      for(let a=e.parentElement;a;a=a.parentElement){a.style.overflow='visible';a.style.maxHeight='none';a.scrollTop=0;}
      window.scrollTo(0,0);
    }""")
    metrics = page.evaluate("""() => {
      const editor=document.querySelector('#unifiedListingEditor');
      const controls=[...document.querySelectorAll('#unifiedListingForm input:not([type=hidden]), #unifiedListingForm select, #unifiedListingForm textarea, #unifiedListingForm button')].filter(n=>n.offsetParent && !n.closest('details:not([open])'));
      const boxes=controls.map((n,i)=>{const r=(n.matches("input[type=radio],input[type=checkbox]") ? n.closest("label") || n : n).getBoundingClientRect();return {i,tag:n.tagName,name:n.name||n.textContent.trim().slice(0,30),left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};});
      const overlaps=[];
      for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
        const a=boxes[i],b=boxes[j],area=Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
        if(area>2)overlaps.push([a.name,b.name,area]);
      }
      const er=editor?.getBoundingClientRect();
      return {docOverflow:document.documentElement.scrollWidth-innerWidth,editorWidth:er?.width||0,editorLeft:er?.left||0,editorRight:er?.right||0,boxes,overlaps};
    }""")
    assert metrics["docOverflow"] <= 1, f"horizontal overflow {metrics['docOverflow']}px in {path.name}"
    assert metrics["editorLeft"] >= -1 and metrics["editorRight"] <= page.viewport_size["width"] + 1, f"editor outside viewport: {path.name}"
    assert not metrics["overlaps"], f"visible controls overlap in {path.name}: {metrics['overlaps'][:3]}"
    for box in metrics["boxes"]:
        assert box["height"] >= 44 or box["tag"] not in {"INPUT", "SELECT", "TEXTAREA", "BUTTON"}, f"control below 44px: {box}"
    page.screenshot(path=str(path), full_page=True)
    from struct import unpack
    height = unpack(">I",path.read_bytes()[20:24])[0]
    assert height >= max((box["bottom"] for box in metrics["boxes"]),default=0)-1, f"capture clipped: {path.name}"
    return metrics


def assert_no_traffic(blocked: list[str]) -> None:
    assert not blocked, f"non-fixture/backend traffic attempted: {blocked}"


def latest_insert_calls(page):
    return page.evaluate("__oneListingFixture.calls.filter(c => c.kind === 'query' && c.name === 'property_listings' && c.args.op === 'insert')")


def rpc_calls(page, name: str):
    return page.evaluate("name => __oneListingFixture.calls.filter(c => c.kind === 'rpc' && c.name === name)", name)


def assert_money_contract(insert_call: dict, rpc_call: dict | None, transaction: str) -> None:
    body = insert_call["args"]["body"]
    if isinstance(body, list):
        assert len(body) == 1
        body = body[0]
    expected = MONEY[transaction]
    actual = {key: body.get(key) for key in ("price", "deposit", "monthly_rent")}
    assert actual == {key: expected[key] for key in actual}, f"wrong canonical property money for {transaction}: {actual}"
    assert body.get("property_type") == transaction, f"wrong property_type: {body}"
    if rpc_call:
        args = rpc_call["args"]
        assert args.get("transaction_type") == transaction, args
        legal = args.get("legal_display") or {}
        for key, value in expected["legal"].items():
            assert legal.get(key) == value, f"wrong legal_display {key} for {transaction}: {legal}"


def save_scenario(browser, public: Path, transaction: str, destination: str, mode: dict | None = None):
    page, blocked, errors = new_page(browser, public, 390)
    open_new_editor(page)
    fill_editor(page, destination, transaction)
    page.evaluate("mode => { __oneListingFixture.clearCalls(); __oneListingFixture.set(mode); }", mode or {})
    button = submit_button(page.locator(FORM_SELECTOR))
    button.click()
    return page, blocked, errors, button


def wait_text(page, pattern: str, timeout: int = 15_000):
    page.get_by_text(re.compile(pattern)).first.wait_for(state="visible", timeout=timeout)


def return_to_list_and_assert_once(page, title: str) -> None:
    page.get_by_role("button", name="목록으로", exact=True).first.click()
    page.get_by_role("heading", name="우리 매물", exact=True).wait_for()
    rows = page.locator("[data-admin-listings] > li").filter(has_text=title)
    assert rows.count() == 1, f"expected exactly one refreshed listing row for {title}, got {rows.count()}"


def run_functional(browser, public: Path) -> dict:
    results: list[str] = []

    # Choosing Jamsilsari before a transaction is not itself an error.
    page, blocked, errors = new_page(browser, public, 390)
    open_new_editor(page)
    form = page.locator(FORM_SELECTOR)
    choose_destination(form, "잠실살이")
    assert page.locator("[data-channel-reason]").inner_text().strip() == "선택한 곳에 올립니다."
    assert not form.locator('[data-field-error="listingChannel"]').inner_text().strip()
    fill_editor(page, "잠실살이", "월세")
    invalid_cases = [
        ("floor-over-total", lambda: visible_label(form, r"^해당 층").fill("36"), "floor", "총층수"),
        ("missing-lot", lambda: visible_label(form, r"주소|소재지").fill("서울 송파구 잠실동"), "address", "지번"),
        ("fee-sum", lambda: (form.locator('[data-fee-details] summary').click(), visible_label(form, r"^관리비\(만원\)").fill("12"), form.locator('[name="fee_item_공용"]').fill("13")), "fee", "합계"),
        ("fee-unitemized", lambda: (form.locator('[data-fee-details]').evaluate("node => node.open = true"), visible_label(form, r"^관리비\(만원\)").fill("12"), form.locator('[name="fee_item_공용"]').fill(""), form.locator('[name="fee_unitemized"]').uncheck()), "fee_unitemized", "확인할 수 없음"),
        ("over-160", lambda: visible_label(form, r"방향 기준").fill("가" * 161), "direction_basis", "160자"),
    ]
    restorers = {
        "floor-over-total": lambda: visible_label(form, r"^해당 층").fill("12"),
        "missing-lot": lambda: visible_label(form, r"주소|소재지").fill("서울 송파구 잠실동 40"),
        "fee-sum": lambda: (visible_label(form, r"^관리비\(만원\)").fill("8"), form.locator('[name="fee_item_공용"]').fill("")),
        "fee-unitemized": lambda: visible_label(form, r"^관리비\(만원\)").fill("8"),
        "over-160": lambda: visible_label(form, r"방향 기준").fill("거실 창 기준"),
    }
    for slug, mutate, error_name, reason in invalid_cases:
        choose_step(form, 3 if error_name.startswith('fee') else 2)
        mutate(); submit_button(form).click()
        message = form.locator(f'[data-field-error="{error_name}"]')
        message.wait_for(state="visible")
        assert reason in message.inner_text(), f"{slug}: {message.inner_text()}"
        assert page.evaluate("name => document.activeElement?.name === name", "address" if error_name == "address" else error_name), f"{slug}: first invalid field did not receive focus"
        assert not latest_insert_calls(page), f"{slug}: invalid form wrote a listing"
        restorers[slug](); form.dispatch_event("change")
    results.extend([f"invalid:{slug}" for slug, *_ in invalid_cases])
    assert_no_traffic(blocked); assert not errors, errors; page.close()

    # Shared fee bases normalize no-fee and date choice to the existing storage contract.
    page, blocked, errors = new_page(browser, public, 390)
    open_new_editor(page); fill_editor(page, "잠실살이", "월세", title="합성 선택값 계약")
    form = page.locator(FORM_SELECTOR)
    choose_step(form, 3)
    pick(form, "관리비는 어떻게 내나요?", "관리비 없음")
    choose_step(form, 2)
    pick(form, "언제 들어올 수 있나요?", "날짜 선택")
    visible_label(form, r"입주 날짜").fill("2027-01-15")
    submit_button(form).click(); wait_text(page, "잠실살이에 올렸습니다")
    rpc = rpc_calls(page, "admin_record_listing_verification")[-1]
    legal = rpc["args"]["legal_display"]
    assert legal["fee"] == 0 and legal["fee_basis"] == "관리비 없음" and "fee_items" not in legal, legal
    assert legal["move_in"] == "2027-01-15", legal
    results.append("controls:fee-base-and-move-in")
    assert_no_traffic(blocked); assert not errors, errors; page.close()

    # LotteReal plus all Jamsilsari transaction/money contracts.
    for transaction, destination in [("매매", "롯데부동산"), ("매매", "잠실살이"), ("전세", "잠실살이"), ("월세", "잠실살이")]:
        page, blocked, errors, _ = save_scenario(browser, public, transaction, destination)
        try:
            page.wait_for_function("() => __oneListingFixture.calls.some(c => c.kind==='query' && c.name==='property_listings' && c.args.op==='insert')", timeout=3500)
        except Exception as exc:
            raise AssertionError(f'{transaction}/{destination}: {page.locator("#propertyFormMessage, [data-field-error]:visible").all_text_contents()} {page.locator(FORM_SELECTOR).evaluate("f=>[...new FormData(f)].filter(([k,v])=>typeof v==='string')")}') from exc
        if destination == "잠실살이":
            page.wait_for_function("() => __oneListingFixture.calls.some(c => c.name==='admin_record_listing_verification')")
        inserts = latest_insert_calls(page)
        rpcs = rpc_calls(page, "admin_record_listing_verification")
        assert len(inserts) == 1, f"{transaction}/{destination}: expected one insert, got {len(inserts)}"
        assert len(rpcs) == (1 if destination == "잠실살이" else 0), f"unexpected publication RPCs: {rpcs}"
        assert_money_contract(inserts[0], rpcs[0] if rpcs else None, transaction)
        assert_no_traffic(blocked)
        assert not errors, errors
        results.append(f"create:{destination}:{transaction}")
        page.close()

    # A fast double click must not duplicate either write.
    page, blocked, errors = new_page(browser, public, 390)
    open_new_editor(page); fill_editor(page, "잠실살이", "월세")
    page.evaluate("__oneListingFixture.clearCalls(); __oneListingFixture.set({delay:250})")
    button = submit_button(page.locator(FORM_SELECTOR)); button.dblclick(delay=10)
    page.wait_for_function("() => __oneListingFixture.calls.some(c => c.name==='admin_record_listing_verification')")
    assert len(latest_insert_calls(page)) == 1, "double click created duplicate property rows"
    assert len(rpc_calls(page, "admin_record_listing_verification")) == 1, "double click duplicated publication RPC"
    results.append("double-click:deduplicated"); assert_no_traffic(blocked); page.close()

    # Publication failure: property remains, retry publishes same ID without inserting again.
    page, blocked, errors, _ = save_scenario(browser, public, "전세", "잠실살이", {"rpc": "fail", "delay": 0})
    wait_text(page, "매물은 저장됐고.*보이지 않습니다.*잠실살이에는 아직")
    assert len(latest_insert_calls(page)) == 1
    listing_id = page.evaluate("__oneListingFixture.listings.at(-1).id")
    page.evaluate("__oneListingFixture.set({rpc:'ok'})")
    page.get_by_role("button", name="다시 올리기", exact=True).click()
    wait_text(page, "잠실살이에 올렸습니다")
    assert len(latest_insert_calls(page)) == 1, "retry inserted the property again"
    retries = rpc_calls(page, "admin_record_listing_verification")
    assert len(retries) == 2 and all(call["args"]["listing_id"] == listing_id for call in retries), retries
    results.append("publish-failure:retry-same-id"); assert_no_traffic(blocked); page.close()

    # Both confirmed failure and unknown result refresh the list before returning to it.
    for title, mode, message in [
        ("합성 게시 실패 목록", {"rpc":"fail"}, "매물은 저장됐고.*잠실살이에는 아직"),
        ("합성 게시 결과 모름", {"rpc":"fail","verificationRead":"fail"}, "게시 결과는 확인하지 못했습니다"),
    ]:
        page, blocked, errors = new_page(browser, public, 390)
        open_new_editor(page); fill_editor(page, "잠실살이", "전세", title=title)
        page.evaluate("mode => { __oneListingFixture.clearCalls(); __oneListingFixture.set(mode); }", mode)
        submit_button(page.locator(FORM_SELECTOR)).click(); wait_text(page, message)
        assert not page.locator(FORM_SELECTOR).locator('button[type="submit"]').is_visible(), "save button remained visible after listing write"
        return_to_list_and_assert_once(page, title)
        results.append("refresh-after:" + ("failure" if mode.get("verificationRead") != "fail" else "unknown"))
        assert_no_traffic(blocked); assert not errors, errors; page.close()

    # Lost publication response commits once; UI must read current state, never auto-write.
    page, blocked, errors, _ = save_scenario(browser, public, "월세", "잠실살이", {"rpc": "lost", "delay": 0})
    page.wait_for_function("() => __oneListingFixture.calls.some(c => c.name==='admin_list_listing_verifications' && c.seq > __oneListingFixture.calls.find(x => x.name==='admin_record_listing_verification').seq)")
    assert len(latest_insert_calls(page)) == 1
    assert len(rpc_calls(page, "admin_record_listing_verification")) == 1, "lost response was automatically retried"
    wait_text(page, "잠실살이에 올렸습니다|현재 상태.*확인")
    results.append("lost-response:readback-no-retry"); assert_no_traffic(blocked); page.close()

    # Lost insert response: read the exact reserved ID, then publish once.
    page, blocked, errors, _ = save_scenario(browser, public, "전세", "잠실살이", {"insert":"lost"})
    wait_text(page, "잠실살이에 올렸습니다")
    inserts = latest_insert_calls(page)
    assert len(inserts) == 1
    listing_id = inserts[0]["args"]["body"][0]["id"]
    assert page.evaluate("id => __oneListingFixture.calls.some(c => c.name==='property_listings' && c.args.filters?.some(f=>f[0]==='eq' && f[1]==='id' && f[2]===id))", listing_id)
    assert [c["args"]["listing_id"] for c in rpc_calls(page, "admin_record_listing_verification")] == [listing_id]
    results.append("lost-insert:exact-id-readback"); assert_no_traffic(blocked); page.close()

    # Failed unlist also refreshes the one saved listing before returning to the list.
    page, blocked, errors = new_page(browser, public, 390)
    row = page.locator("[data-admin-listings] > li").filter(has_text="기존 잠실 전세")
    edit_from_card(row)
    page.locator(FORM_SELECTOR).locator('[data-listing-steps] button:not(:disabled)').first.wait_for()
    choose_destination(page.locator(FORM_SELECTOR), "롯데부동산")
    page.evaluate("__oneListingFixture.set({unlist:'fail'})")
    submit_button(page.locator(FORM_SELECTOR)).click(); wait_text(page, "이전 내용이 그대로 보입니다")
    return_to_list_and_assert_once(page, "기존 잠실 전세")
    results.append("refresh-after:unlist-failure")
    assert_no_traffic(blocked); assert not errors, errors; page.close()

    # Edit uses latest history, then both channel motions and closed state.
    page, blocked, errors = new_page(browser, public, 390)
    page.evaluate("__oneListingFixture.set({delay:250})")
    row = page.locator("[data-admin-listings] > li").filter(has_text="기존 잠실 전세")
    edit_from_card(row)
    page.locator(EDITOR_SELECTOR).wait_for(state="visible")
    wait_text(page, "게시 기록을 불러오는 중입니다")
    assert page.locator(FORM_SELECTOR).locator("input:disabled, select:disabled, textarea:disabled").count() > 0
    page.evaluate("__oneListingFixture.set({delay:0})")
    form = page.locator(FORM_SELECTOR)
    choose_step(form, 2)
    assert visible_label(form, r"주소|소재지").input_value() == "서울 송파구 잠실동 40"
    choose_step(form, 3)
    assert visible_label(form, r"전세금|보증금").input_value() == "68000"
    assert "site_visit" in page.evaluate("__oneListingFixture.verifications.at(-1).tier")
    choose_destination(form, "롯데부동산")
    submit_button(form).click()
    page.wait_for_function("() => __oneListingFixture.calls.some(c => c.name==='admin_unlist_from_platform')")
    # Return to edit and move back to Jamsilsari.
    page.get_by_role("button", name="목록으로", exact=True).last.click(); page.get_by_role("heading", name="우리 매물", exact=True).wait_for()
    edit_from_card(row); page.locator(EDITOR_SELECTOR).wait_for()
    fill_editor(page, "잠실살이", "전세", title="기존 잠실 전세")
    submit_button(page.locator(FORM_SELECTOR)).click()
    page.wait_for_function("() => __oneListingFixture.calls.filter(c => c.name==='admin_record_listing_verification').length >= 1")
    page.get_by_role("button", name="목록으로", exact=True).last.click(); page.get_by_role("heading", name="우리 매물", exact=True).wait_for()
    row.locator('summary').click()
    row.locator('[data-close]').click()
    page.wait_for_function("() => __oneListingFixture.calls.some(c => c.name==='admin_set_listing_closed')")
    page.get_by_role("heading", name="우리 매물", exact=True).wait_for()
    page.locator('[data-listing-tabs]').get_by_role('tab', name=re.compile('^거래 완료')).click()
    edit_from_card(row)
    wait_text(page, "거래가 끝난 매물입니다")
    assert page.get_by_role("button", name="다시 공개", exact=True).is_visible()
    results.extend(["edit:latest-history", "motion:jamsilsari-to-lotte", "motion:lotte-to-jamsilsari", "close:both-channels", "closed:reason-and-reopen"])
    assert_no_traffic(blocked); assert not errors, errors; page.close()
    return {"checks": results, "count": len(results)}


def edit_from_card(row):
    button = row.locator('[data-edit]')
    button.wait_for(state='attached')
    if not button.is_visible():
        row.locator('summary').click()
    button.click()


def open_state(browser, public: Path, width: int, destination: str, filled: bool):
    page, blocked, errors = new_page(browser, public, width)
    open_new_editor(page)
    form = page.locator(FORM_SELECTOR); choose_destination(form, destination)
    if filled: fill_editor(page, destination, "월세")
    return page, blocked, errors


def run_visual_matrix(browser, public: Path, out: Path, widths=VIEWPORTS) -> list[dict]:
    manifest = []
    for width in widths:
        states = []
        for slug, destination, filled in [
            ("lotte-empty", "롯데부동산", False), ("lotte-filled", "롯데부동산", True),
            ("jamsilsari-empty", "잠실살이", False), ("jamsilsari-filled", "잠실살이", True),
        ]:
            page, blocked, errors = open_state(browser, public, width, destination, filled)
            path = out / f"{width}-{slug}.png"; metrics = capture(page, path)
            states.append({"state": slug, "file": path.name, "metrics": metrics}); assert_no_traffic(blocked); page.close()

        page, blocked, errors = open_state(browser, public, width, "잠실살이", True)
        choose_step(page.locator(FORM_SELECTOR), 2)
        visible_label(page.locator(FORM_SELECTOR), r"^해당 층").fill("36")
        submit_button(page.locator(FORM_SELECTOR)).click()
        page.locator(f'{FORM_SELECTOR} [data-field-error="floor"]').wait_for(state="visible")
        path = out / f"{width}-validation-error.png"; states.append({"state":"validation-error","file":path.name,"metrics":capture(page,path)}); assert_no_traffic(blocked); page.close()

        page, blocked, errors = open_state(browser, public, width, "잠실살이", True)
        page.evaluate("__oneListingFixture.set({rpc:'fail'})"); submit_button(page.locator(FORM_SELECTOR)).click(); wait_text(page, "매물은 저장됐고.*잠실살이에는 아직")
        path = out / f"{width}-publication-failure.png"; states.append({"state":"publication-failure","file":path.name,"metrics":capture(page,path)}); assert_no_traffic(blocked); page.close()

        page, blocked, errors = open_state(browser, public, width, "잠실살이", True)
        submit_button(page.locator(FORM_SELECTOR)).click(); wait_text(page, "잠실살이에 올렸습니다")
        for label in ("손님 화면 보기", "하나 더 올리기", "목록으로"):
            assert page.get_by_role("button", name=label, exact=True).count() or page.get_by_role("link", name=label, exact=True).count(), f"missing completion action: {label}"
        path = out / f"{width}-complete.png"; states.append({"state":"complete","file":path.name,"metrics":capture(page,path)}); assert_no_traffic(blocked); page.close()

        page, blocked, errors = new_page(browser, public, width)
        row = page.locator("[data-admin-listings] > li").filter(has_text="기존 잠실 전세")
        edit_from_card(row); page.locator(EDITOR_SELECTOR).wait_for(state="visible")
        path = out / f"{width}-edit-latest.png"; states.append({"state":"edit-latest","file":path.name,"metrics":capture(page,path)}); assert_no_traffic(blocked); page.close()
        manifest.append({"width": width, "states": states})
    return manifest


def verify_repo(repo: Path, chromium: Path) -> Path:
    repo = repo.resolve(); public = repo / "public"
    if not (public / "admin/dashboard.html").is_file():
        raise SystemExit(f"--repo does not contain public/admin/dashboard.html: {repo}")
    if not chromium.is_file() or not os.access(chromium, os.X_OK):
        raise SystemExit(f"Chromium executable unavailable: {chromium}")
    return public


def main() -> None:
    args = parse_args(); public = verify_repo(args.repo, args.chromium)
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with TemporaryDirectory(prefix="admin-one-listing-") as home, sync_playwright() as tooling:
        browser = tooling.chromium.launch(executable_path=str(args.chromium), headless=True, args=list(CHROME_ARGS), env={**os.environ,"HOME":home,"XDG_CACHE_HOME":f"{home}/cache","XDG_CONFIG_HOME":f"{home}/config"})
        widths = tuple(args.width or VIEWPORTS) if args.phase != "functional" else ()
        functional = run_functional(browser, public) if args.phase != "visual" else None
        visual = run_visual_matrix(browser, public, args.out, widths)
        browser.close()
    captures = sorted(state['file'] for group in visual for state in group['states'])
    assert len(captures) == len(widths) * 8 and all((args.out / file).is_file() for file in captures)
    manifest = {"fixture":"synthetic in-browser auth/Supabase; no backend, authorization, database, or deployment evidence","selector_adaptation":{"editor":EDITOR_SELECTOR,"form":FORM_SELECTOR},"viewports":list(widths),"functional":functional,"visual":visual,"captures":captures}
    suffix = '' if args.phase == 'all' else '-' + args.phase + ''.join(f'-{width}' for width in widths)
    (args.out / f"manifest{suffix}.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"PASS: {functional['count'] if functional else 0} functional checks; {len(captures)} screenshots; widths={widths}; no backend traffic")


if __name__ == "__main__":
    main()
