"""Exercise guest listing requests and the real admin request UI in Chromium.

All application traffic is intercepted at a synthetic origin. The request switch is
only enabled by the route fixture; no database, authentication or deployment is used.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import mimetypes
import os
import socket
import subprocess
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ORIGIN = "https://request-fixture.invalid"
VIEWPORTS = (360, 390, 1280)
REQUEST_ID = "90000000-0000-4000-8000-000000000001"

CONFIG = """export const ENABLE_SIGN_IN=false;export const ENABLE_CONTRACTS=false;
export const ENABLE_REQUESTS=true;export const MEMBER_LISTINGS_ENABLED=false;
export const MEMBER_INQUIRY_ROUTING_ENABLED=false;export const MEMBER_PHOTOS_ENABLED=false;
export const KAKAO_MAP_JS_KEY='';export const MAP_CSP_APPROVED=false;"""

CLIENT = r"""
const errors={failure:{code:'P0001',message:'synthetic failure'},duplicate:{code:'P0001',message:'duplicate request'},daily:{code:'P0001',message:'daily limit: 3 requests'},invalid:{code:'23514',message:'synthetic constraint'}};
export function getClient(){return {from:table=>({insert:async payload=>{
  const mode=sessionStorage.getItem('request-mode')||'success';
  if(errors[mode]) return {data:null,error:errors[mode]};
  const row={id:'90000000-0000-4000-8000-000000000001',status:'new',created_at:'2026-12-25T01:00:00.000Z',reject_reason:null,...payload};
  localStorage.setItem('request-fixture-row',JSON.stringify(row));
  return {data:null,error:null};
}})}};
"""

APP_CONFIG = "export const APP_CONFIG={BACKEND_PROVIDER:'supabase',SUPABASE_URL:'https://fixture.invalid',SUPABASE_KEY:'inert-fixture'};"


def load_admin_sdk(repo: Path) -> str:
    path = repo / "scripts" / "admin_ui_rehearsal.py"
    spec = importlib.util.spec_from_file_location("admin_ui_rehearsal_fixture", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader
    spec.loader.exec_module(module)
    sdk = module.SDK
    sdk = sdk.replace(
        "const tables={property_listings:listings,inquiries:[],inquiry_comments:[],market_reports:[],pf_public_listing_verifications_h1:verifications,pf_tenancies:[]};",
        "const requestRows=()=>{try{const row=JSON.parse(localStorage.getItem('request-fixture-row')||'null');return row?[row]:[]}catch{return []}};\n"
        "const tables={property_listings:listings,inquiries:[],inquiry_comments:[],market_reports:[],pf_public_listing_verifications_h1:verifications,pf_tenancies:[]};",
    )
    sdk = sdk.replace(
        "if(name==='admin_count_new_intake_items') return 0;\n  return [];",
        "if(name==='admin_count_new_intake_items') return 0;\n"
        "  if(name==='admin_set_listing_request_status'){const rows=requestRows();if(rows[0]){rows[0].status=args.new_status;localStorage.setItem('request-fixture-row',JSON.stringify(rows[0]));}return true;}\n"
        "  return [];",
    )
    sdk = sdk.replace(
        "const client={auth,storage,from:table=>query(table),rpc:(name,args={})=>{\n"
        "  if(name==='admin_list_property_listings'){record('rpc',name,args);return query('property_listings');}",
        "const client={auth,storage,from:table=>query(table),rpc:(name,args={},opts={})=>{\n"
        "  if(name==='admin_list_property_listings'){record('rpc',name,args);return query('property_listings');}\n"
        "  if(name==='admin_list_listing_requests'){record('rpc',name,args);const q=query('pf_listing_requests',requestRows());if(opts?.count)q.select('*',opts);return q;}",
    )
    if "requestRows" not in sdk or "admin_set_listing_request_status" not in sdk:
        raise RuntimeError("admin fixture patch did not apply")
    return sdk


def content_type(path: Path) -> str | None:
    if path.suffix in {".js", ".mjs"}:
        return "application/javascript"
    return mimetypes.guess_type(path)[0]


def serve(route, public: Path, admin_sdk: str, blocked: list[str]) -> None:
    url = urlsplit(route.request.url)
    if url.scheme == "https" and url.netloc == "fonts.googleapis.com" and route.request.method == "GET":
        route.fulfill(content_type="text/css", body="")
        return
    if (url.scheme, url.netloc) != ("https", "request-fixture.invalid") or route.request.method != "GET":
        blocked.append(route.request.url)
        route.abort()
        return
    if url.path == "/jamsilsari/js/config.mjs":
        route.fulfill(content_type="application/javascript", body=CONFIG)
        return
    if url.path == "/jamsilsari/js/client.mjs":
        route.fulfill(content_type="application/javascript", body=CLIENT)
        return
    if url.path == "/js/vendor/supabase-2.45.4.min.js":
        route.fulfill(content_type="application/javascript", body=admin_sdk)
        return
    if url.path == "/js/config/appConfig.js":
        route.fulfill(content_type="application/javascript", body=APP_CONFIG)
        return
    path = (public / url.path.lstrip("/")).resolve()
    if not path.is_relative_to(public) or not path.is_file():
        route.fulfill(status=404, body="fixture route not found")
        return
    route.fulfill(path=str(path), content_type=content_type(path))


def open_page(browser, public: Path, admin_sdk: str, width: int):
    page = browser.new_page(viewport={"width": width, "height": 900})
    blocked: list[str] = []
    errors: list[str] = []
    page.route("**/*", lambda route: serve(route, public, admin_sdk, blocked))
    page.on("console", lambda msg: errors.append(f"console:{msg.type}:{msg.text}") if msg.type == "error" else None)
    page.on("pageerror", lambda error: errors.append(f"page:{error}"))
    return page, blocked, errors


def fill_valid(page) -> None:
    page.select_option('[name="transaction_type"]', "매매")
    page.select_option('[name="property_type"]', "아파트")
    page.select_option('[name="complex_name"]', "리센츠")
    assert page.input_value('[name="district"]') == "잠실동"
    assert "올림픽로 135" in page.input_value('[name="address_text"]')
    page.fill('[name="price_manwon"]', "334000")
    assert page.locator('.amount-live').filter(has_text="33억 4,000만").count() == 1
    page.select_option('[name="owner_role"]', "소유자")
    page.fill('[name="owner_name"]', "합성 의뢰인")
    page.fill('[name="owner_phone"]', "010-1234-5678")
    page.check('[name="privacy_consent"]')
    page.check('[name="optional_consent"]')
    page.check('[name="brokerage_consent"]')


def assert_clean(page, blocked: list[str], errors: list[str]) -> None:
    assert not errors, errors
    assert not [url for url in blocked if not ("fonts.googleapis.com" in url or "fonts.gstatic.com" in url)], blocked
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


def run_guest_matrix(browser, public: Path, admin_sdk: str, out: Path) -> list[dict]:
    results = []
    for width in VIEWPORTS:
        page, blocked, errors = open_page(browser, public, admin_sdk, width)
        page.goto(f"{ORIGIN}/jamsilsari/request.html", wait_until="networkidle")
        page.locator("#request-form").wait_for(state="visible")
        assert page.evaluate("window.innerWidth") == width
        assert page.locator("fieldset").count() == 3
        fill_valid(page)
        page.evaluate("window.scrollTo(0, 0)")
        capture = out / f"request-{width}.png"
        page.screenshot(path=str(capture), full_page=True)
        assert_clean(page, blocked, errors)
        results.append({"viewport": width, "capture": capture.name, "height": page.evaluate("document.documentElement.scrollHeight"), "console_errors": len(errors)})
        page.close()
    return results


def run_submission_states(browser, public: Path, admin_sdk: str) -> dict:
    observed = {}
    for mode, expected in [
        ("failure", "잠시 접수할 수 없습니다"),
        ("duplicate", "이미 접수되어 있습니다"),
        ("daily", "3회를 모두 사용했습니다"),
        ("invalid", "접수 기준에 맞지 않습니다"),
    ]:
        page, blocked, errors = open_page(browser, public, admin_sdk, 390)
        page.goto(f"{ORIGIN}/jamsilsari/request.html", wait_until="networkidle")
        page.evaluate("mode => sessionStorage.setItem('request-mode',mode)", mode)
        fill_valid(page)
        page.locator('#request-form button[type="submit"]').click()
        page.locator("#request-form [role=status]").filter(has_text=expected).wait_for()
        observed[mode] = page.locator("#request-form [role=status]").inner_text()
        assert_clean(page, blocked, errors)
        page.close()

    page, blocked, errors = open_page(browser, public, admin_sdk, 390)
    page.goto(f"{ORIGIN}/jamsilsari/request.html", wait_until="networkidle")
    page.locator('#request-form button[type="submit"]').click()
    page.locator('.field-error').filter(has_text="선택해 주세요").first.wait_for()
    observed["client_invalid"] = page.locator('#request-form [role=status]').inner_text()
    assert "항목을 확인" in observed["client_invalid"]
    assert_clean(page, blocked, errors)
    page.close()
    return observed


def run_success_and_admin(browser, public: Path, admin_sdk: str, out: Path) -> dict:
    context = browser.new_context(viewport={"width": 390, "height": 900})
    blocked: list[str] = []
    errors: list[str] = []
    context.route("**/*", lambda route: serve(route, public, admin_sdk, blocked))
    page = context.new_page()
    page.on("console", lambda msg: errors.append(f"console:{msg.type}:{msg.text}") if msg.type == "error" else None)
    page.on("pageerror", lambda error: errors.append(f"page:{error}"))
    page.goto(f"{ORIGIN}/jamsilsari/request.html", wait_until="networkidle")
    fill_valid(page)
    page.locator('#request-form button[type="submit"]').click()
    page.get_by_role("heading", name="등록 요청을 받았습니다").wait_for()
    stored = page.evaluate("JSON.parse(localStorage.getItem('request-fixture-row'))")
    assert stored["price_manwon"] == "334000" and stored["privacy_consent"] is True

    page.goto(f"{ORIGIN}/admin/dashboard.html?synthetic=1#pf-requests", wait_until="domcontentloaded")
    page.locator("#pf-requests-section").wait_for(state="visible", timeout=15_000)
    help_close = page.locator("[data-admin-help-dialog] .admin-help-close")
    if help_close.is_visible():
        help_close.click()
    card = page.locator("#pf-requests-body fieldset.pf-ledger-row").filter(has_text="잠실동 · 매매")
    card.wait_for(timeout=15_000)
    card.get_by_role("button", name="확인 시작").click()
    page.get_by_text("확인을 시작했습니다.", exact=True).wait_for(timeout=10_000)
    assert page.evaluate("JSON.parse(localStorage.getItem('request-fixture-row')).status") == "reviewing"
    card = page.locator("#pf-requests-body fieldset.pf-ledger-row").filter(has_text="잠실동 · 매매")
    card.get_by_role("button", name="매물로 만들기").click()
    title = page.locator("#modalTitle")
    assert title.text_content() == "등록 요청 게시 초안"
    editor_visible = title.is_visible()
    if not editor_visible:
        # The editor is moved into the unrelated, hidden 'our listings' section.
        assert page.locator("#properties-section #unifiedListingEditor").count() == 1
        assert not page.locator("#properties-section").is_visible()
    submit = page.locator('#unifiedListingForm [type="submit"]')
    assert submit.is_disabled()
    capture = out / "admin-request-publish-prep-390.png"
    page.screenshot(path=str(capture), full_page=True)
    assert not errors, errors
    assert not [url for url in blocked if not ("fonts.googleapis.com" in url or "fonts.gstatic.com" in url)], blocked
    context.close()
    return {"stored_fields": sorted(stored), "status": "reviewing", "capture": capture.name,
            "publish_editor_visible": editor_visible, "publish_submit_disabled": True}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--chromium", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    public = args.repo.resolve() / "public"
    args.out.mkdir(parents=True, exist_ok=True)
    admin_sdk = load_admin_sdk(args.repo.resolve())
    with TemporaryDirectory(prefix="request-rehearsal-") as home:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0)); port = probe.getsockname()[1]
        profile = Path(home) / "chromium-profile"
        profile.mkdir(exist_ok=True)
        command = [str(args.chromium), "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
                   "--disable-crashpad", "--disable-breakpad", f"--remote-debugging-port={port}", f"--user-data-dir={profile}", "about:blank"]
        process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        try:
            for _ in range(100):
                try:
                    with urlopen(f"http://127.0.0.1:{port}/json/version", timeout=.2): break
                except OSError: time.sleep(.05)
            else:
                process.terminate(); stderr = process.communicate(timeout=5)[1]
                raise RuntimeError(f"Chromium DevTools endpoint did not start: {stderr[-2000:]}")
            with sync_playwright() as tooling:
                browser = tooling.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
                guest = run_guest_matrix(browser, public, admin_sdk, args.out)
                states = run_submission_states(browser, public, admin_sdk)
                admin = run_success_and_admin(browser, public, admin_sdk, args.out)
                browser.close()
        finally:
            process.terminate()
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
    manifest = {
        "fixture": "intercepted synthetic browser storage; no real Auth, Supabase, database, deployment or publication",
        "switch": "ENABLE_REQUESTS=true only in intercepted config.mjs; repository config remains false",
        "guest_viewports": guest,
        "submission_states": states,
        "admin_flow": admin,
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))
    if not admin["publish_editor_visible"]:
        raise SystemExit("Blocked: publishing draft editor is under the hidden 'our listings' section")


if __name__ == "__main__":
    main()
