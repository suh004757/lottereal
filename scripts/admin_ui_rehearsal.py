"""Rehearse the reviewed admin listing workflow against an in-browser fixture.

The real admin HTML, CSS and JavaScript modules run in Chromium. Only the
Supabase SDK/config boundary is replaced; every non-fixture application request
is blocked. Use ``--mode strict`` after integrating the reviewed admin changes.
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

ORIGIN = "https://admin-fixture.invalid"
VIEWPORTS = (360, 390, 1280)
NEW_TITLE = "합성 저장 직후 매물"
NEW_ADDRESS = "서울 송파구 잠실동 40"

SDK = r"""
const FIXED_NOW='2026-12-23T00:30:00.000Z';
const user={id:'11111111-1111-4111-8111-111111111111',email:'fixture@example.invalid',app_metadata:{role:'admin'}};
const session={user};
const ok=(data,count=null)=>({data,error:null,count});
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const kinds=['매매','전세','월세'];
const listings=Array.from({length:30},(_,i)=>{
  const type=kinds[i%3], n=i+1, closed=n>=26;
  return {id:uuid(n),title:n===1?'아주 긴 이름의 잠실 리센츠 123동 남향 한강 전망 합성 매물':`합성 ${type} 매물 ${String(n).padStart(2,'0')}`,
    address:n%7===0?'서울 송파구 문정동 12':`서울 송파구 ${n%2?'잠실동':'신천동'} ${30+n}`,
    city:'서울',district:'송파구',property_type:type,price:type==='매매'?125000:type==='전세'?68000:n===3?2000:95,
    deposit:type==='월세'?(n===3?null:3000):type==='전세'?68000:null,monthly_rent:type==='월세'&&n!==3?95:null,
    description:n===3?'옛 형식 자료 · 보증금 2000 월세 157만원':'합성 자료로만 확인하는 관리자 리허설 매물입니다.',
    contact_name:'합성 담당자',contact_phone:'0507-1402-5055',contact_email:'fixture@example.invalid',images:[],
    last_verified_at:n%4===0?'2026-11-01T00:00:00.000Z':'2026-12-20T00:00:00.000Z',created_at:new Date(Date.parse(FIXED_NOW)-n*60000).toISOString(),
    closed_at:closed?'2026-12-22T00:00:00.000Z':null};
});
let nextId=101;
const verifications=[];
const legalFor=(n,type)=>({location:listings[n-1].address,area:84.5,use:'공동주택',total_floors:35,floor:12,rooms:3,baths:2,direction:'남향',direction_basis:'거실 창 기준',approved_on:'2008-07-15',parking:1,move_in:'즉시',fee:8,fee_basis:'정액 관리비',...(type==='매매'?{price:125000}:type==='전세'?{deposit:68000}:{deposit:3000,rent:95})});
for(let n=11;n<=18;n++) verifications.push({id:uuid(300+n),listing_id:uuid(n),tier:'owner_listed',listing_scope:'unknown',verified_at:'2026-12-22T00:00:00.000Z',transaction_type:listings[n-1].property_type,legal_display:legalFor(n,listings[n-1].property_type),tenant_method:null});
const unavailableIds=new Set(Array.from({length:7},(_,i)=>uuid(19+i)));
const tables={property_listings:listings,inquiries:[],inquiry_comments:[],market_reports:[],pf_public_listing_verifications_h1:verifications,pf_tenancies:[]};
const calls=[];
const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
function record(kind,name,args={}){ calls.push({seq:calls.length+1,kind,name,args:clone(args)}); }
function query(table, preset){
  const state={filters:[],op:'read',body:null,count:false,head:false,range:null,limit:null,orders:[],single:false,maybe:false,projection:'*',executed:false,result:null,preset};
  const execute=()=>{
    if(state.executed) return state.result;
    state.executed=true;
    record('query',table,{op:state.op,filters:state.filters,range:state.range,projection:state.projection});
    if(preset!==undefined){ state.result=ok(clone(preset),Array.isArray(preset)?preset.length:null); return state.result; }
    let source=tables[table]||[];
    if(table==='pf_public_listing_verifications_h1'){
      const latest=new Map(source.map(row=>[row.listing_id,row]));
      source=[...latest.values()].filter(row=>row.tier!=='withdrawn');
    }
    if(table==='pf_public_listing_verifications_h1' && new URLSearchParams(location.search).has('verification_fail')){
      state.result={data:null,error:{message:'synthetic verification lookup failure',code:'FIXTURE'},count:null}; return state.result;
    }
    let rows=source.filter(row=>state.filters.every(([op,key,value])=>{
      if(op==='eq') return row[key]===value;
      if(op==='is') return row[key]===value;
      if(op==='gte') return String(row[key]||'')>=String(value);
      if(op==='gt') return String(row[key]||'')>String(value);
      if(op==='in') return value.includes(row[key]);
      return true;
    }));
    for(const [key,ascending] of [...state.orders].reverse()) rows.sort((a,b)=>String(a[key]??'').localeCompare(String(b[key]??''))*(ascending?1:-1));
    if(state.op==='insert'){
      rows=(Array.isArray(state.body)?state.body:[state.body]).map(item=>({id:item.id||uuid(nextId++),created_at:FIXED_NOW,last_verified_at:FIXED_NOW,closed_at:null,...clone(item)}));
      source.push(...rows);
    } else if(state.op==='update') {
      rows.forEach(row=>Object.assign(row,clone(state.body)));
    }
    const count=rows.length;
    if(state.range) rows=rows.slice(state.range[0],state.range[1]+1);
    if(Number.isInteger(state.limit)) rows=rows.slice(0,state.limit);
    let data=state.head?null:clone(rows);
    if(state.single) data=data?.[0]??null;
    if(state.maybe) data=table==='pf_public_listing_verifications_h1'?(data?.at(-1)??null):(data?.[0]??null);
    state.result=ok(data,state.count?count:null);
    return state.result;
  };
  const proxy=new Proxy({}, {get:(_,name)=>{
    if(name==='then') return (resolve,reject)=>Promise.resolve(execute()).then(resolve,reject);
    if(name==='select') return (projection='*',opts={})=>{state.projection=projection;state.count=Boolean(opts?.count);state.head=Boolean(opts?.head);return proxy;};
    if(name==='insert'||name==='update') return body=>{state.op=name;state.body=body;return proxy;};
    if(name==='eq'||name==='is'||name==='gte'||name==='gt'||name==='in') return (key,value)=>{state.filters.push([name,key,value]);return proxy;};
    if(name==='order') return (key,opts={})=>{state.orders.push([key,opts.ascending!==false]);return proxy;};
    if(name==='range') return (from,to)=>{state.range=[from,to];return proxy;};
    if(name==='limit') return value=>{state.limit=value;return proxy;};
    if(name==='single') return ()=>{state.single=true;return Promise.resolve(execute());};
    if(name==='maybeSingle') return ()=>{state.maybe=true;return Promise.resolve(execute());};
    if(name==='or') return ()=>proxy;
    return ()=>proxy;
  }});
  return proxy;
}
async function rpcValue(name,args={}){
  record('rpc',name,args);
  if(name==='pf_admin_m1_ready') return true;
  if(name==='pf_h1_fields_ready') return true;
  if(name==='admin_list_property_listings') return '__CHAIN__';
  if(name==='admin_list_listing_verifications') return clone(verifications.filter(v=>v.listing_id===args.listing_id).sort((a,b)=>b.verified_at.localeCompare(a.verified_at)));
  if(name==='admin_record_listing_verification'){
    const row={id:uuid(400+verifications.length),verified_at:FIXED_NOW,...clone(args)};
    verifications.push(row); unavailableIds.delete(args.listing_id); return row.id;
  }
  if(name==='admin_unlist_from_platform'){
    verifications.push({id:uuid(500+verifications.length),listing_id:args.listing_id,tier:'withdrawn',listing_scope:'unknown',verified_at:FIXED_NOW,transaction_type:null,legal_display:{},tenant_method:null}); return true;
  }
  if(name==='admin_set_listing_closed'){
    const row=listings.find(item=>item.id===args.listing_id); if(row) row.closed_at=args.closed?FIXED_NOW:null;
    if(args.closed) verifications.push({id:uuid(600+verifications.length),listing_id:args.listing_id,tier:'withdrawn',listing_scope:'unknown',verified_at:FIXED_NOW,legal_display:{}});
    return clone(row);
  }
  if(name==='admin_confirm_listing_available'){
    const row=listings.find(item=>item.id===args.listing_id); if(row) row.last_verified_at=FIXED_NOW; return clone(row);
  }
  if(name==='admin_set_inquiry_status') return true;
  if(name==='admin_member_listing_queue'||name==='admin_list_offices') return [];
  if(name==='admin_count_new_intake_items') return 0;
  return [];
}
const auth={getUser:async()=>ok({user}),getSession:async()=>ok({session}),refreshSession:async()=>ok({session}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>ok(null)};
const storage={from:()=>({upload:async path=>ok({path}),getPublicUrl:path=>({data:{publicUrl:`https://admin-fixture.invalid/storage/${path}`}})})};
const client={auth,storage,from:table=>query(table),rpc:(name,args={})=>{
  if(name==='admin_list_property_listings'){record('rpc',name,args);return query('property_listings');}
  const promise=rpcValue(name,args);
  return {then:(resolve,reject)=>promise.then(data=>resolve(ok(data,Array.isArray(data)?data.length:null)),reject),select:()=>query('__rpc__',[]),order:()=>query('__rpc__',[])};
}};
globalThis.__adminFixture={calls,listings,verifications,unavailableIds,summary:()=>({calls:clone(calls),listings:clone(listings),verifications:clone(verifications)})};
globalThis.supabase={createClient:()=>client};
"""

APP_CONFIG = "export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert-fixture'};"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", type=Path, required=True, help="Full Chromium/Chrome executable path")
    parser.add_argument("--out", type=Path, required=True, help="Directory for PNG captures and manifest.json")
    parser.add_argument(
        "--mode", choices=("strict", "capture"), default="strict",
        help="strict asserts the reviewed workflow; capture records base-revision gaps while still exercising the UI",
    )
    return parser.parse_args()


def serve_fixture(route, root: Path, blocked: list[str]) -> None:
    url = urlsplit(route.request.url)
    if url.scheme == "https" and url.netloc in {"fonts.googleapis.com", "fonts.gstatic.com"}:
        route.continue_()
        return
    if (url.scheme, url.netloc) != ("https", "admin-fixture.invalid") or route.request.method != "GET":
        blocked.append(route.request.url)
        route.abort()
        return
    path = (root / url.path.lstrip("/")).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        route.fulfill(status=404, body="fixture route not found")
    elif url.path == "/js/vendor/supabase-2.45.4.min.js":
        route.fulfill(content_type="application/javascript", body=SDK)
    elif url.path == "/js/config/appConfig.js":
        route.fulfill(content_type="application/javascript", body=APP_CONFIG)
    else:
        mime = "application/javascript" if path.suffix in {".js", ".mjs"} else mimetypes.guess_type(path)[0]
        route.fulfill(path=str(path), content_type=mime)


def goto_properties(page) -> None:
    page.goto(f"{ORIGIN}/admin/dashboard.html?synthetic=1#properties", wait_until="domcontentloaded")
    page.locator("#properties-section").wait_for(state="visible")
    page.locator("[data-admin-listings] tr").nth(29).wait_for(timeout=15_000)


def capture(page, path: Path) -> None:
    page.evaluate("document.fonts.ready")
    overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
    assert overflow <= 1, f"horizontal document overflow ({overflow}px): {path.name}"
    page.screenshot(path=str(path), full_page=True)


def fill_listing_form(page, title: str = NEW_TITLE) -> None:
    form = page.locator("#propertyForm")
    values = {
        "title": title, "address": NEW_ADDRESS, "city": "서울", "district": "송파구",
        "contactName": "합성 담당자", "contactEmail": "fixture@example.invalid",
        "description": "실제 운영 자료가 아닌 브라우저 리허설용 합성 매물입니다.",
    }
    for name, value in values.items():
        control = form.locator(f'[name="{name}"]')
        if control.count():
            control.fill(value)
    tx = form.locator('[name="transactionType"]')
    tx.select_option(label="월세")
    for name, value in (("price", "77777"), ("deposit", "3000"), ("monthlyRent", "95")):
        control = form.locator(f'[name="{name}"]')
        if control.count() and control.is_visible():
            control.fill(value)


def open_publish_for_listing(page, title: str, allow_fallback: bool = False) -> str:
    modal = page.locator("#propertyModal.active")
    immediate = modal.get_by_role("button", name=re.compile("잠실살이에 올리기"))
    if modal.count() and immediate.count() and immediate.first.is_visible():
        immediate.first.click()
    else:
        if modal.count():
            close = page.get_by_role("button", name="닫기", exact=True)
            (close.last if close.count() else page.locator("#cancelModal")).click()
        page.evaluate("location.hash='properties'")
        page.locator("#properties-section").wait_for(state="visible")
        row = page.locator("[data-admin-listings] tr").filter(has_text=title)
        row.get_by_role("button", name="잠실살이에 올리기", exact=True).click()
    page.locator("#pf-listings-section").wait_for(state="visible")
    selected = page.locator('[data-listing-id]').filter(has_text=title)
    try:
        selected.wait_for(timeout=3_000 if allow_fallback else 15_000)
        return title
    except Exception:
        if not allow_fallback:
            raise
        first = page.locator('[data-listing-id]').first
        first.wait_for(timeout=15_000)
        return first.locator('legend').inner_text()


def fill_publication_form(page, title: str) -> None:
    card = page.locator("[data-listing-id]").filter(has_text=title)
    details = card.locator("details")
    if not details.evaluate("node => node.open"):
        details.locator("summary").click()
    form = details.locator("form").last
    values = {
        "location": NEW_ADDRESS, "area": "84.5", "use": "공동주택", "total_floors": "35",
        "floor": "12", "rooms": "3", "baths": "2", "direction": "남향", "direction_basis": "거실 창 기준",
        "approved_on": "2008-07-15", "parking": "1", "move_in": "즉시", "deposit": "3000", "rent": "95",
        "price": "95000", "fee": "25", "fee_basis": "정액 관리비", "authority": "소유자 본인 전화 확인",
        "requested_on": "2026-12-23", "advertising_terms": "합성 리허설 조건", "visited_on": "2026-12-22",
        "visitor": "합성 확인자", "visit_scope": "내부 전체", "visit_evidence": "fixture-photo-1",
    }
    for name, value in values.items():
        control = form.locator(f'[name="{name}"]')
        if control.count() and control.first.is_visible() and control.first.evaluate("node => node.matches('input, textarea')"):
            control.first.fill(value)
    for select in form.locator("select").all():
        if select.is_visible() and not select.input_value():
            options = select.locator("option").evaluate_all("nodes => nodes.map(n => n.value).filter(Boolean)")
            if options:
                select.select_option(options[0])
    for checkbox in form.locator('input[type="checkbox"]').all():
        if checkbox.is_visible():
            checkbox.check()
    form.dispatch_event("input")


def click_more_if_needed(row, action_name: str) -> None:
    button = row.get_by_role("button", name=action_name, exact=True)
    if button.count() and button.first.is_visible():
        button.first.click()
        return
    more = row.get_by_role("button", name=re.compile("더 보기"))
    if not more.count():
        more = row.locator('summary').filter(has_text='더 보기')
    if more.count():
        more.first.click()
    button = row.get_by_role("button", name=action_name, exact=True)
    button.first.click()


def run_viewport(browser, root: Path, out: Path, width: int, strict: bool) -> dict:
    page = browser.new_page(viewport={"width": width, "height": 900})
    blocked: list[str] = []
    page.route("**/*", lambda route: serve_fixture(route, root, blocked))
    page.on("dialog", lambda dialog: dialog.accept())
    errors: list[str] = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    gaps: list[str] = []

    goto_properties(page)
    rows = page.locator("[data-admin-listings] tr")
    assert rows.count() == 30, f"expected 30 synthetic rows at {width}px, got {rows.count()}"
    matrix = rows.evaluate_all("nodes => nodes.map(row => [...row.cells].map(cell => cell.innerText.trim()))")
    types = {kind for cells in matrix for kind in ("매매", "전세", "월세") if kind in cells[1]}
    visibilities = {cells[2] for cells in matrix}
    assert types == {"매매", "전세", "월세"}, f"missing transaction types at {width}px: {types}"
    assert {"롯데부동산", "잠실살이", "거래 완료"} <= visibilities, f"missing visibility states at {width}px: {visibilities}"
    assert any("아주 긴 이름의" in cells[0] for cells in matrix), "long-name fixture was not rendered"
    unavailable = "불러오지 못함" in visibilities and "확인 못 함" not in visibilities
    legacy_monthly = next(cells[1] for cells in matrix if "합성 월세 매물 03" in cells[0])
    legacy_price_ok = all(token in legacy_monthly for token in ("2,000", "157", "/"))
    if strict:
        assert legacy_price_ok, f"legacy monthly-rent display is not deposit / rent: {legacy_monthly}"
    else:
        if not unavailable:
            gaps.append("base revision still renders 확인 못 함 instead of 불러오지 못함")
        if not legacy_price_ok:
            gaps.append("base revision does not format legacy monthly rent as deposit / rent")
    capture(page, out / f"{width}-01-list-30-states.png")
    if width < 768:
        page.get_by_role("button", name="메뉴", exact=True).click()
    active_nav = page.locator('[data-admin-navigation] [aria-current="page"]:visible')
    assert active_nav.count() == 1 and "우리 매물" in active_nav.inner_text()
    capture(page, out / f"{width}-07-active-navigation.png")
    if width < 768:
        page.keyboard.press("Escape")

    initial_list_calls = page.evaluate("__adminFixture.calls.filter(c => c.name === 'admin_list_property_listings').length")
    page.locator("#listingSearch").fill("아주 긴 이름의")
    page.locator("[data-admin-listings] tr").filter(has_text="아주 긴 이름의").wait_for(timeout=15_000)
    page.locator("#listingSearch").fill("")
    page.locator("[data-admin-listings] tr").nth(29).wait_for(timeout=15_000)
    page.locator("#listingVisibilityFilter").select_option(label="거래 완료")
    page.locator("[data-admin-listings] tr").filter(has_text="거래 완료").first.wait_for(timeout=15_000)
    page.locator("#listingVisibilityFilter").select_option(value="")
    page.locator("[data-admin-listings] tr").nth(29).wait_for(timeout=15_000)
    filtered_list_calls = page.evaluate("__adminFixture.calls.filter(c => c.name === 'admin_list_property_listings').length")
    if strict:
        assert initial_list_calls == 1, f"listing data was fetched {initial_list_calls} times during initial render"
        assert filtered_list_calls == initial_list_calls, "search/filter triggered a backend listing reload"
    elif filtered_list_calls != initial_list_calls:
        gaps.append("base revision reloads listings for client-side search/filter")

    offpage_title = "합성 전세 매물 20"
    offpage_row = page.locator("[data-admin-listings] tr").filter(has_text=offpage_title)
    click_more_if_needed(offpage_row, "잠실살이에 올리기")
    page.locator("#pf-listings-section").wait_for(state="visible")
    try:
        page.locator("[data-listing-id]").filter(has_text=offpage_title).wait_for(timeout=2_000 if not strict else 15_000)
    except Exception:
        if strict:
            raise
        gaps.append("base revision cannot open a selected listing outside the first 12 platform rows")
    page.evaluate("location.hash='properties'")
    page.locator("#properties-section").wait_for(state="visible")

    page.locator("#addPropertyBtn").click()
    page.locator("#propertyModal.active").wait_for()
    fill_listing_form(page)
    capture(page, out / f"{width}-02-add-listing.png")

    # Deliberately submit a required-field error and retain the visible invalid field.
    title = page.locator('#propertyForm [name="title"]')
    title.fill("")
    page.locator('#propertyForm button[type="submit"]').click()
    assert title.evaluate("node => !node.checkValidity() || node.getAttribute('aria-invalid') === 'true'")
    capture(page, out / f"{width}-03-validation-error.png")
    title.fill(NEW_TITLE)

    before = page.evaluate("__adminFixture.listings.length")
    page.locator('#propertyForm button[type="submit"]').click()
    page.wait_for_function("before => __adminFixture.listings.length === before + 1", arg=before, timeout=15_000)
    success = page.get_by_text("저장했습니다. 지금은 롯데부동산에 보입니다.", exact=False)
    reviewed_success = success.count() > 0 and success.first.is_visible()
    if strict:
        assert reviewed_success, "post-save confirmation with publish and close actions is missing"
        assert page.get_by_role("button", name="잠실살이에 올리기", exact=True).count(), "post-save publish action is missing"
        assert page.get_by_role("button", name="닫기", exact=True).count(), "post-save close action is missing"
        page.wait_for_timeout(1_200)
        assert page.locator("#propertyModal.active").count(), "post-save confirmation closed automatically"
    elif not reviewed_success:
        gaps.append("reviewed post-save confirmation is not present at base revision")
        page.wait_for_timeout(1100)
        page.evaluate("location.hash='properties'")
        page.locator("[data-admin-listings]").get_by_text(NEW_TITLE, exact=True).wait_for(timeout=15_000)
    capture(page, out / f"{width}-04-after-save.png")

    publication_title = open_publish_for_listing(page, NEW_TITLE, allow_fallback=not strict)
    if publication_title != NEW_TITLE:
        gaps.append("selected listing outside the first platform page could not be opened at base revision")
    fill_publication_form(page, publication_title)
    capture(page, out / f"{width}-05-jamsilsari-form.png")

    lifecycle = []
    if width == 390:
        card = page.locator("[data-listing-id]").filter(has_text=publication_title)
        publish = card.get_by_role("button", name="잠실살이에 올리기", exact=True)
        assert publish.is_enabled(), "synthetic publication form did not become valid"
        publish.click()
        page.wait_for_function("() => __adminFixture.calls.some(c => c.name === 'admin_record_listing_verification')", timeout=15_000)
        lifecycle.append("publish")
        page.locator("#pf-listings-section").get_by_text("잠실살이에 올렸습니다", exact=False).first.wait_for(timeout=15_000)
        page.evaluate("location.hash='properties'")
        page.locator("#properties-section").wait_for(state="visible")
        row = page.locator("[data-admin-listings] tr").filter(has_text=publication_title)
        row.wait_for(timeout=15_000)
        try:
            row.get_by_text("잠실살이", exact=True).wait_for(timeout=2_000 if not strict else 15_000)
        except Exception:
            if strict:
                raise
            page.locator("#listingSearch").dispatch_event("input")
            row = page.locator("[data-admin-listings] tr").filter(has_text=publication_title)
            row.get_by_text("잠실살이", exact=True).wait_for(timeout=15_000)
        lifecycle.append("visibility:jamsilsari")
        edit_publication = row.get_by_role("button", name=re.compile("잠실살이에 올리기|올린 내용 고치기"))
        click_more_if_needed(row, '올린 내용 고치기' if strict else edit_publication.first.inner_text().strip())
        page.locator("#pf-listings-section").wait_for(state="visible")
        page.locator(f'[data-listing-id]').filter(has_text=publication_title).wait_for(timeout=15_000)
        unpublish = page.locator(f'[data-listing-id]').filter(has_text=publication_title).get_by_role("button", name="잠실살이에서 내리기", exact=True)
        unpublish.click()
        page.wait_for_function("() => __adminFixture.calls.some(c => c.name === 'admin_unlist_from_platform')", timeout=15_000)
        lifecycle.append("unpublish")
        page.evaluate("location.hash='properties'")
        page.locator("#properties-section").wait_for(state="visible")
        row = page.locator("[data-admin-listings] tr").filter(has_text=publication_title)
        row.wait_for(timeout=15_000)
        try:
            row.get_by_text("롯데부동산", exact=True).wait_for(timeout=2_000 if not strict else 15_000)
        except Exception:
            if strict:
                raise
            page.locator("#listingSearch").dispatch_event("input")
            row = page.locator("[data-admin-listings] tr").filter(has_text=publication_title)
            row.get_by_text("롯데부동산", exact=True).wait_for(timeout=15_000)
        lifecycle.append("visibility:lotte")
        click_more_if_needed(row, "거래 완료")
        page.wait_for_function("() => __adminFixture.calls.some(c => c.name === 'admin_set_listing_closed')", timeout=15_000)
        lifecycle.append("close")
        page.wait_for_function("title => __adminFixture.listings.find(x => x.title === title)?.closed_at", arg=publication_title, timeout=15_000)

    fixture = page.evaluate("__adminFixture.summary()")
    page.evaluate("location.href=location.pathname+'?verification_fail#properties'")
    page.locator('[data-admin-listings] td').get_by_text('불러오지 못함', exact=True).first.wait_for(state='visible')
    capture(page, out / f'{width}-06-channel-error.png')
    if strict and errors:
        raise AssertionError(f"page errors at {width}px: {errors}")
    assert not [url for url in blocked if "fixture.invalid" not in url], f"unexpected upstream requests: {blocked}"
    page.close()
    return {"width": width, "captures": 7, "rows": 30, "lifecycle": lifecycle, "gaps": gaps, "page_errors": errors, "blocked_requests": blocked, "rpc_calls": [c["name"] for c in fixture["calls"] if c["kind"] == "rpc"]}


def main() -> None:
    args = parse_args()
    if not args.chromium.is_file() or not os.access(args.chromium, os.X_OK):
        raise SystemExit(f"Chromium executable is unavailable: {args.chromium}")
    root = Path(__file__).resolve().parents[1] / "public"
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright

    with TemporaryDirectory(prefix="admin-rehearsal-") as home, sync_playwright() as tooling:
        browser = tooling.chromium.launch(
            executable_path=str(args.chromium), headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-crash-reporter"],
            env={**os.environ, "HOME": home, "XDG_CACHE_HOME": f"{home}/cache", "XDG_CONFIG_HOME": f"{home}/config"},
        )
        results = [run_viewport(browser, root, args.out, width, args.mode == "strict") for width in VIEWPORTS]
        browser.close()

    captures = sorted(path.name for path in args.out.glob("*.png"))
    assert len(captures) == len(VIEWPORTS) * 7, f"expected 21 captures, got {len(captures)}"
    manifest = {
        "fixture": "synthetic in-browser Supabase adapter; no Auth, RPC authorization, database or deployment evidence",
        "mode": args.mode,
        "viewports": list(VIEWPORTS),
        "captures": captures,
        "results": results,
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lifecycle = next(result["lifecycle"] for result in results if result["width"] == 390)
    print(f"PASS: {len(captures)} captures across {VIEWPORTS}; 30-row state matrix; lifecycle={','.join(lifecycle) or 'capture-only'}; mode={args.mode}")


if __name__ == "__main__":
    main()
