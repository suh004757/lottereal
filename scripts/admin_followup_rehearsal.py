"""Click-regress Today, market reports, and Performance with synthetic data."""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

import admin_ui_rehearsal as base
from admin_one_listing_rehearsal import choose_step

ORIGIN = base.ORIGIN
VIEWPORTS = (360, 390, 1280)


def fixture_sdk() -> str:
    sdk = base.SDK
    old_tables = "const tables={property_listings:listings,inquiries:[],inquiry_comments:[],market_reports:[],pf_public_listing_verifications_h1:verifications,pf_tenancies:[]};"
    new_tables = """const tables={property_listings:listings,inquiries:[
  {id:uuid(701),property_id:uuid(1),name:'합성 문의자',phone:'010-0000-0000',email:'fixture@example.invalid',message:'합성 문의',status:'unread',created_at:FIXED_NOW},
  {id:uuid(702),property_id:uuid(2),name:'합성 문의자2',phone:'010-0000-0000',email:'fixture@example.invalid',message:'합성 문의2',status:'unread',created_at:FIXED_NOW},
  {id:uuid(703),property_id:uuid(3),name:'읽은 문의자',phone:'010-0000-0000',email:'fixture@example.invalid',message:'읽은 합성 문의',status:'read',created_at:FIXED_NOW}],inquiry_comments:[],market_reports:[
  {id:uuid(801),slug:'synthetic-published',title:'합성 공개 시장 글',summary:'합성',status:'published',created_at:'2026-12-20T00:00:00Z',updated_at:'2026-12-20T00:00:00Z',view_count:91,metadata:null},
  {id:uuid(802),slug:'synthetic-draft',title:'합성 초안 시장 글',summary:'합성',status:'draft',created_at:'2026-12-19T00:00:00Z',updated_at:'2026-12-19T00:00:00Z',view_count:0,metadata:null}],pf_public_listing_verifications_h1:verifications,pf_tenancies:[],pf_channel_monthly:[
  {month:'2026-07-01',channel:'zigbang',ad_spend_krw:110000,contracts:1,note:null},
  {month:'2026-09-01',channel:'zigbang',ad_spend_krw:220000,contracts:2,note:null},
  {month:'2026-11-01',channel:'other',ad_spend_krw:90000,contracts:0,note:null},
  {month:'2026-12-01',channel:'zigbang',ad_spend_krw:330000,contracts:3,note:'기존 합성 값'}]};"""
    assert old_tables in sdk
    sdk = sdk.replace(old_tables, new_tables)

    old_source = "let source=tables[table]||[];"
    new_source = """let source=tables[table]||[];
    const params=new URLSearchParams(location.search);
    if(params.has('today_fail') && ['property_listings','inquiries'].includes(table)){
      state.result={data:null,error:{message:'synthetic today failure',code:'FIXTURE'},count:null}; return state.result;
    }
    if(params.has('today_empty') && table==='inquiries') source=[];
    if(params.has('today_empty') && table==='property_listings') source=source.map(row=>({...row,last_verified_at:FIXED_NOW}));
    if(params.has('metrics_empty') && table==='pf_channel_monthly') source=[];"""
    assert old_source in sdk
    sdk = sdk.replace(old_source, new_source)

    old_rpc = """if(name==='admin_member_listing_queue'||name==='admin_list_offices') return [];
  if(name==='admin_count_new_intake_items') return 0;
  return [];"""
    new_rpc = """const params=new URLSearchParams(location.search);
  if(params.has('today_fail') && ['admin_member_listing_queue','admin_list_listing_requests'].includes(name)) throw new Error('synthetic today failure');
  if(name==='admin_list_listing_requests') return params.has('today_empty')?[]:[{status:'new'}];
  if(name==='admin_member_listing_queue') return params.has('today_empty')?[]:[{status:'paused',notice_received_at:'2026-12-22T00:00:00Z',open_reports:0,last_confirmed_at:'2026-12-22T00:00:00Z'}];
  if(name==='admin_list_offices') return [];
  if(name==='admin_count_new_intake_items') return params.has('today_empty')?0:1;
  if(name==='admin_set_channel_monthly'){
    const index=tables.pf_channel_monthly.findIndex(row=>row.month===args.month&&row.channel===args.channel);
    const row={month:args.month,channel:args.channel,ad_spend_krw:args.ad_spend_krw,contracts:args.contracts,note:args.note};
    if(index<0) tables.pf_channel_monthly.push(row); else tables.pf_channel_monthly[index]=row;
    return true;
  }
  return [];"""
    assert old_rpc in sdk
    sdk = sdk.replace(old_rpc, new_rpc)
    sdk = sdk.replace("globalThis.__adminFixture={calls,listings,verifications,unavailableIds,summary:",
                      "globalThis.__adminFixture={calls,listings,verifications,unavailableIds,tables,summary:")
    return sdk


def serve(route, root: Path, blocked: list[str]) -> None:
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
        route.fulfill(content_type="application/javascript", body=fixture_sdk())
    elif url.path == "/js/config/appConfig.js":
        route.fulfill(content_type="application/javascript", body=base.APP_CONFIG)
    else:
        mime = "application/javascript" if path.suffix in {".js", ".mjs"} else mimetypes.guess_type(path)[0]
        route.fulfill(path=str(path), content_type=mime)


def open_section(page, section: str) -> None:
    page.evaluate("section => { location.hash = section; }", section)
    page.locator(f"#{section}-section").wait_for(state="visible")


def capture(page, path: Path) -> None:
    page.evaluate("document.fonts.ready")
    overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
    assert overflow <= 1, f"horizontal overflow {overflow}px in {path.name}"
    page.evaluate("""() => {
      for (const node of [document.documentElement,document.body,document.querySelector('.admin-dashboard-shell'),document.querySelector('.admin-main')].filter(Boolean)) {
        node.dataset.captureStyle=node.getAttribute('style')||'';
        Object.assign(node.style,{height:'auto',maxHeight:'none',overflow:'visible'});
      }
    }""")
    page.screenshot(path=str(path), full_page=True)
    page.evaluate("""() => {
      for (const node of document.querySelectorAll('[data-capture-style]')) {
        const value=node.dataset.captureStyle;
        if(value) node.setAttribute('style',value); else node.removeAttribute('style');
        delete node.dataset.captureStyle;
      }
    }""")


def run_viewport(browser, root: Path, out: Path, width: int) -> dict:
    page = browser.new_page(viewport={"width": width, "height": 900})
    page.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2', '1')")
    blocked: list[str] = []
    errors: list[str] = []
    page.route("**/*", lambda route: serve(route, root, blocked))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(f"{ORIGIN}/admin/dashboard.html?synthetic=1#dashboard", wait_until="domcontentloaded")

    today = page.locator("[data-admin-today]")
    today.get_by_text("새 문의", exact=True).wait_for()
    page.wait_for_function("![...document.querySelectorAll('[data-admin-today] li')].some(li => !li.hidden && li.textContent.includes('불러오는 중'))")
    visible = today.locator("li:visible")
    assert visible.count() == 4, today.inner_text()
    assert visible.locator(":scope > div > strong").all_inner_texts() == [
        "새 문의", "기한 있는 일", "집 내놓기 요청", "확인한 지 30일 지난 매물"]
    assert all(visible.nth(i).locator(":scope > div > p").inner_text().strip() for i in range(4))
    assert page.locator('[data-site-count]').count() == 2
    assert "2건" in visible.nth(0).inner_text()
    assert page.get_by_text("해 보면 좋은 일", exact=True).is_visible()
    capture(page, out / f"{width}-today.png")

    open_section(page, "reports")
    rows = page.locator("[data-admin-reports] tr")
    rows.nth(1).wait_for()
    assert rows.count() == 2
    assert page.locator("#reports-section").get_by_text("시장 글 작성", exact=True).count() == 0
    capture(page, out / f"{width}-reports.png")

    open_section(page, "pf-metrics")
    page.get_by_text("최근 6개월 광고비", exact=True).wait_for()
    assert page.locator(".pf-performance-chart").count() == 2
    assert page.locator(".pf-performance-table tbody tr").count() == 6
    assert page.get_by_text("입력 없음", exact=True).count() > 0
    capture(page, out / f"{width}-performance.png")

    clicks: list[str] = []
    if width == 390:
        open_section(page, "dashboard")
        today.get_by_role("link", name="답하기", exact=True).click()
        page.locator("#inquiries-section").wait_for(state="visible")
        page.locator("[data-admin-inquiries] tr").nth(1).wait_for()
        assert page.locator("[data-admin-inquiries] tr").count() == 2
        assert page.locator("[data-admin-inquiries] tr").filter(has_text="읽은 문의자").count() == 0
        page.get_by_role("button", name="전체 문의 보기", exact=True).click()
        page.locator("[data-admin-inquiries] tr").filter(has_text="읽은 문의자").wait_for()
        assert not page.locator("[data-inquiry-filter]").is_visible()
        clicks.append("today-filter")

        open_section(page, "reports")
        published = rows.filter(has_text="합성 공개 시장 글")
        assert published.get_by_role("button", name="글 보기", exact=True).is_visible()
        assert published.get_by_role("button", name="내리기", exact=True).count() == 0
        clicks.append("reports-read-only")

        open_section(page, "pf-metrics")
        page.get_by_text("이번 달 숫자 적기", exact=True).click()
        form = page.locator("#pf-metrics-body form")
        assert form.locator('[name="channel"]').input_value() == "zigbang"
        assert form.locator('[name="ad_spend_krw"]').input_value() == "330000"
        form.locator('[name="ad_spend_krw"]').fill("440000")
        form.get_by_role("button", name="숫자 저장", exact=True).click()
        page.get_by_text("이번 달 숫자를 저장했습니다.", exact=True).wait_for()
        assert page.evaluate("__adminFixture.tables.pf_channel_monthly.find(row=>row.month==='2026-12-01'&&row.channel==='zigbang').ad_spend_krw") == 440000
        page.get_by_text("이번 달 숫자 적기", exact=True).click()
        form = page.locator("#pf-metrics-body form")
        form.locator('[name="month"]').fill("2026-09")
        form.locator('[name="month"]').dispatch_event("change")
        assert form.locator('[name="ad_spend_krw"]').input_value() == "220000"
        form.locator('[name="ad_spend_krw"]').fill("250000")
        form.get_by_role("button", name="숫자 저장", exact=True).click()
        page.get_by_text("2026-09 숫자를 저장했습니다.", exact=True).wait_for()
        assert page.evaluate("__adminFixture.tables.pf_channel_monthly.find(row=>row.month==='2026-12-01'&&row.channel==='zigbang').ad_spend_krw") == 440000
        assert page.evaluate("__adminFixture.tables.pf_channel_monthly.find(row=>row.month==='2026-09-01').ad_spend_krw") == 250000
        clicks.append("performance-edit")

        empty = browser.new_page(viewport={"width": width, "height": 900})
        empty.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2', '1')")
        empty.route("**/*", lambda route: serve(route, root, []))
        empty.goto(f"{ORIGIN}/admin/dashboard.html?today_empty=1#dashboard", wait_until="domcontentloaded")
        empty.get_by_text("급한 일이 없습니다.", exact=False).wait_for()
        assert empty.locator("[data-admin-today] li:visible").count() == 0
        empty.close()
        clicks.append("today-empty")

        failed = browser.new_page(viewport={"width": width, "height": 900})
        failed.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2', '1')")
        failed.route("**/*", lambda route: serve(route, root, []))
        failed.goto(f"{ORIGIN}/admin/dashboard.html?today_fail=1#dashboard", wait_until="domcontentloaded")
        failed.locator("[data-admin-today]").get_by_text("불러오지 못함", exact=True).first.wait_for()
        assert not failed.get_by_text("급한 일이 없습니다.", exact=False).is_visible()
        failed.close()
        clicks.append("today-failure")

        no_data = browser.new_page(viewport={"width": width, "height": 900})
        no_data.add_init_script("localStorage.setItem('lr-admin-guide-seen-v2', '1')")
        no_data.route("**/*", lambda route: serve(route, root, []))
        no_data.goto(f"{ORIGIN}/admin/dashboard.html?metrics_empty=1#pf-metrics", wait_until="domcontentloaded")
        no_data.locator("#pf-metrics-section").wait_for(state="visible")
        no_data.get_by_text("이번 달 광고비", exact=True).wait_for()
        assert no_data.locator(".pf-performance-kpi").filter(has_text="입력 없음").count() == 3
        no_data.close()
        clicks.append("performance-empty")

    assert not errors, f"page errors at {width}px: {errors}"
    assert not blocked, f"unexpected requests at {width}px: {blocked}"
    page.close()
    return {"width": width, "clicks": clicks, "page_errors": errors, "blocked_requests": blocked}


def run_help(browser, root: Path, out: Path, width: int) -> dict:
    page = browser.new_page(viewport={"width": width, "height": 900})
    blocked, errors = [], []
    page.route("**/*", lambda route: serve(route, root, blocked))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(f"{ORIGIN}/admin/dashboard.html#dashboard",wait_until="domcontentloaded")
    guide=page.get_by_role("heading", name="관리자 화면 안내",exact=True)
    guide.wait_for()
    page.screenshot(path=str(out/f'{width}-first-guide.png'))
    page.get_by_role("button",name="건너뛰기",exact=True).click()
    page.reload(wait_until="domcontentloaded")
    page.locator('#dashboard-section [data-admin-help-open]').wait_for()
    assert not guide.is_visible()
    page.evaluate("location.hash='properties'")
    page.locator('.shared-admin-nav__add').click()
    choose_step(page.locator('#unifiedListingForm'), 3)
    title=page.locator('#unifiedListingForm [name=title]')
    title.fill('도움말 작성 보존 시험')
    opener=page.locator('#unifiedListingEditor [data-admin-help-open]')
    opener.click()
    panel=page.locator('.admin-help-panel')
    panel.wait_for()
    assert panel.bounding_box()['x'] == 0 if width < 600 else panel.bounding_box()['x'] > 0
    page.screenshot(path=str(out/f'{width}-listing-help.png'))
    page.keyboard.press('Escape')
    assert opener.evaluate('e => e === document.activeElement')
    assert title.input_value() == '도움말 작성 보존 시험'
    assert not blocked and not errors, (blocked, errors)
    page.close()
    return {'width':width,'checks':['first visit','return visit','editor help','focus and value retained']}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if not args.chromium.is_file() or not os.access(args.chromium, os.X_OK):
        raise SystemExit(f"Chromium executable is unavailable: {args.chromium}")
    root = Path(__file__).resolve().parents[1] / "public"
    args.out.mkdir(parents=True, exist_ok=True)
    from playwright.sync_api import sync_playwright
    with TemporaryDirectory(prefix="admin-followup-") as home, sync_playwright() as tooling:
        browser = tooling.chromium.launch(executable_path=str(args.chromium), headless=True,
            args=["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--disable-crash-reporter"],
            env={**os.environ,"HOME":home,"XDG_CACHE_HOME":f"{home}/cache","XDG_CONFIG_HOME":f"{home}/config"})
        results = [run_viewport(browser,root,args.out,width) for width in VIEWPORTS]
        help_results = [run_help(browser,root,args.out,width) for width in VIEWPORTS]
        browser.close()
    captures = sorted(path.name for path in args.out.glob("*.png"))
    assert len(captures) == 15, f"expected 15 captures, got {len(captures)}"
    manifest = {"fixture":"synthetic browser backend; no live Auth, database, RPC authorization or deployment evidence",
        "viewports":list(VIEWPORTS),"captures":captures,"results":results,"help":help_results}
    (args.out / "manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("PASS: C/D/E/F synthetic click regression; 15 captures; states=tasks,empty,failure,reports-read-only,performance-data,performance-empty,performance-edit")


if __name__ == "__main__":
    main()
