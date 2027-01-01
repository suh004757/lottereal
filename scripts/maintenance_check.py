#!/usr/bin/env python3
"""Static-site and Supabase maintenance check for 롯데부동산."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"

PUBLIC_CONTENT_HTML = (
    PUBLIC / "report.html",
    PUBLIC / "disputes.html",
)
PUBLIC_CONTENT_JS = (
    PUBLIC / "js" / "reportPage.js",
    PUBLIC / "js" / "reportLandingPage.js",
    PUBLIC / "js" / "utils" / "reportDates.mjs",
)
VENDOR_SHA256 = {
    "jamsilsari/vendor/pdfjs/pdf.min.mjs": "522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42",
    "jamsilsari/vendor/pdfjs/pdf.worker.min.mjs": "b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31",
    "jamsilsari/vendor/pdfjs/korean-cmaps.mjs": "e46530a8ec2f2f9cdf4dfb4310cac542f1279d22143bfe451e7b1aa9e13f9880",
    "js/vendor/dompurify-3.4.15.min.js": "f263b05369e050fa175d4ecb9c9358eb4253602d510297adfb31df48b2f1c4d5",
    "js/vendor/marked-18.0.11.min.js": "69451c8541c9c1e7a4bf3ffc6f73c4d89633de92bfbe3e484dfe182ef8091f88",
    "js/vendor/supabase-2.45.4.min.js": "96277ec00e19df476d7396a8a2586b41ed1033dcf680f5aa79b0c556059792b8",
}
ALLOWED_JSDELIVR_URLS = set()
FORBIDDEN_DEPENDENCY_FILES = (
    "js/plugins.js",
    "js/active.js",
    "js/jquery/jquery-3.7.1.min.js",
    "css/animate.css",
    "css/owl.carousel.css",
    "css/magnific-popup.css",
    "css/font-awesome.min.css",
    "css/themify-icons.css",
)
FORBIDDEN_DEPENDENCY_BASENAMES = {
    "plugins.js",
    "active.js",
    "jquery-3.7.1.min.js",
}
FORBIDDEN_DEPENDENCY_REFS = (
    "js/jquery/",
    "js/bootstrap.min.js",
    "js/popper.min.js",
    "simplemde",
    "cdn.jsdelivr.net/npm/dompurify",
    "cdn.jsdelivr.net/npm/marked",
)
PUBLIC_CSP = (
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-src 'none'; "
    "script-src 'self' https://www.googletagmanager.com https://wcs.pstatic.net; script-src-attr 'none'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; "
    "img-src 'self' data: blob: https:; connect-src 'self' https://itcztvceelfvppjwhmvl.supabase.co "
    "https://www.google-analytics.com https://region1.google-analytics.com https://wcs.naver.com; form-action 'self'; upgrade-insecure-requests"
)
# Only the two pages that draw the neighbourhood map may load the Kakao Maps SDK.
MAP_CSP = PUBLIC_CSP.replace(
    "https://wcs.pstatic.net;", "https://wcs.pstatic.net https://dapi.kakao.com https://t1.kakaocdn.net;"
).replace("supabase.co ", "supabase.co https://dapi.kakao.com ")
ADMIN_CSP = (
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-src 'none'; "
    "script-src 'self'; script-src-attr 'none'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; "
    "img-src 'self' data: blob: https:; connect-src 'self' https://itcztvceelfvppjwhmvl.supabase.co; "
    "form-action 'self'; upgrade-insecure-requests"
)


ALERT_PAGE_CSP = {
    'admin/phone-alert.html': (
        "default-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'none'; "
        "script-src 'self'; script-src-attr 'none'; style-src 'self'; img-src 'self'; "
        "connect-src 'self' https://itcztvceelfvppjwhmvl.supabase.co; manifest-src 'self'; worker-src 'self'; form-action 'none'"
    ),
    'admin/alert-connect.html': (
        "default-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'none'; "
        "script-src 'self'; script-src-attr 'none'; style-src 'self'; img-src 'self'; "
        "connect-src https://itcztvceelfvppjwhmvl.supabase.co; form-action 'none'"
    ),
    'admin/alert-recipients.html': ADMIN_CSP.replace("img-src 'self' data: blob: https:", "img-src 'self' data:")
        .replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"),
}
ALERT_PAGE_CSP['admin/contract-check.html'] = ALERT_PAGE_CSP['admin/alert-recipients.html']


def _share_csp(base):
    return (base
            .replace("https://wcs.naver.com;", "https://wcs.naver.com https://kapi.kakao.com/v2/api/kakaolink/talk/template/default;")
            .replace("form-action 'self';", "form-action 'self' https://sharer.kakao.com/picker/link;"))


PRIVATE_LINK_CSP = (
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-src 'none'; "
    "script-src 'self'; script-src-attr 'none'; style-src 'self'; font-src 'self' data:; "
    "img-src 'self' data:; connect-src 'self' https://itcztvceelfvppjwhmvl.supabase.co; "
    "form-action 'none'; upgrade-insecure-requests"
)
# The complex page has no map, so it may load only the pinned sharing SDK file.
PAGE_CSP = {
    'jamsilsari/index.html': MAP_CSP,
    'jamsilsari/owner-check.html': PRIVATE_LINK_CSP,
    'jamsilsari/status.html': PRIVATE_LINK_CSP,
    'jamsilsari/inquiry.html': PRIVATE_LINK_CSP,
    # Contracts are read on the visitor's device: this page may not connect anywhere.
    'jamsilsari/contract-check.html': (
        "default-src 'self'; base-uri 'self'; object-src 'none'; frame-src 'none'; script-src 'self'; script-src-attr 'none'; "
        "style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self'; form-action 'none'; upgrade-insecure-requests"),
    'jamsilsari/listing.html': _share_csp(MAP_CSP),
    'jamsilsari/complex.html': _share_csp(PUBLIC_CSP.replace(
        'https://wcs.pstatic.net;', 'https://wcs.pstatic.net https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js;')),
    **ALERT_PAGE_CSP,
}


class LinkParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs: list[tuple[str, str]] = []

    def handle_starttag(self, tag, attrs):
        attrs_d = dict(attrs)
        for attr in ("href", "src"):
            value = attrs_d.get(attr)
            if value:
                self.refs.append((tag, value))


def is_local_ref(ref: str) -> bool:
    if ref.startswith(("http://", "https://", "mailto:", "tel:", "#", "javascript:")):
        return False
    if ref.startswith("data:"):
        return False
    return True


def check_local_links(paths=None) -> list[str]:
    errors: list[str] = []
    html_paths = paths if paths is not None else REPO.glob("**/*.html")
    for html in sorted(html_paths):
        if ".git" in html.parts:
            continue
        parser = LinkParser()
        parser.feed(html.read_text(encoding="utf-8", errors="ignore"))
        for _tag, ref in parser.refs:
            path_part = ref.split("?", 1)[0].split("#", 1)[0]
            if not path_part or not is_local_ref(path_part):
                continue
            if path_part.startswith("/"):
                target = PUBLIC / (path_part.lstrip("/") or "index.html")
            else:
                target = html.parent / path_part
            target = target.resolve()
            try:
                target.relative_to(REPO.resolve())
            except ValueError:
                errors.append(f"{html.relative_to(REPO)} -> outside repo: {ref}")
                continue
            if not target.exists():
                errors.append(f"{html.relative_to(REPO)} -> missing {ref}")
    return errors


def check_js_syntax(paths=None) -> list[str]:
    errors: list[str] = []
    node = subprocess.run(["bash", "-lc", "command -v node"], text=True, capture_output=True)
    if node.returncode != 0:
        return ["node not available; skipped JS syntax check"]
    js_paths = paths if paths is not None else (PUBLIC / "js").glob("**/*.js")
    for js in sorted(js_paths):
        result = subprocess.run(["node", "--check", str(js)], text=True, capture_output=True, timeout=20)
        if result.returncode != 0:
            errors.append(f"node --check failed: {js.relative_to(REPO)}: {result.stderr.strip()[:300]}")
    return errors


def check_vendor_integrity() -> list[str]:
    errors: list[str] = []
    for relative, expected_hash in VENDOR_SHA256.items():
        path = PUBLIC / relative
        if not path.is_file():
            errors.append(f"missing pinned vendor asset: {relative}")
            continue
        actual_hash = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual_hash != expected_hash:
            errors.append(f"vendor hash mismatch: {relative}")

    for relative in FORBIDDEN_DEPENDENCY_FILES:
        if (PUBLIC / relative).exists():
            errors.append(f"forbidden dependency file: {relative}")

    authored_sources = sorted(
        list(PUBLIC.glob("**/*.html"))
        + list((PUBLIC / "js").glob("**/*.js"))
        + list((PUBLIC / "js").glob("**/*.mjs"))
        + list(PUBLIC.glob("**/*.css"))
    )
    for source_path in authored_sources:
        if ".git" in source_path.parts or "vendor" in source_path.parts:
            continue
        source = source_path.read_text(encoding="utf-8", errors="ignore")
        source_lower = source.lower()
        for marker in FORBIDDEN_DEPENDENCY_REFS:
            if marker in source_lower:
                errors.append(f"forbidden dependency reference: {source_path.relative_to(REPO)} -> {marker}")
        for quoted_ref in re.findall(r"[\"']([^\"']+)[\"']", source):
            clean_ref = re.split(r"[?#]", quoted_ref, maxsplit=1)[0].replace("\\", "/")
            basename = clean_ref.rsplit("/", 1)[-1].lower()
            if basename in FORBIDDEN_DEPENDENCY_BASENAMES:
                errors.append(f"forbidden dependency reference: {source_path.relative_to(REPO)} -> {quoted_ref}")
        raw_jsdelivr_urls = set(re.findall(r"(?:(?:https:)?//)cdn\.jsdelivr\.net/[^\s\"'`<>]+", source))
        jsdelivr_urls = {url.rstrip(";,)>") for url in raw_jsdelivr_urls}
        for url in sorted(jsdelivr_urls - ALLOWED_JSDELIVR_URLS):
            errors.append(f"unexpected jsDelivr executable: {source_path.relative_to(REPO)} -> {url}")
        residual_source = source
        for url in raw_jsdelivr_urls:
            residual_source = residual_source.replace(url, "")
        if re.search(r"jsdelivr\s*\.\s*net", residual_source, re.IGNORECASE):
            errors.append(f"constructed jsDelivr reference: {source_path.relative_to(REPO)}")
    return errors


NO_REFERRER_PAGES = {
    "admin/phone-alert.html",
    "admin/alert-connect.html",
    "jamsilsari/owner-check.html",
    "jamsilsari/status.html",
    "jamsilsari/inquiry.html",
    "jamsilsari/visit.html",
    "404.html",
    "redirect/zigbang-inquiry.html",
    "jamsilsari/dashboard.html",
    "jamsilsari/invite.html",
    "jamsilsari/office-invite.html",
    "jamsilsari/office.html",
    "jamsilsari/login.html",
}


class ReferrerPolicyParser(HTMLParser):
    """Collect referrer declarations and check their position in the authored head."""

    EXTRA_TEXT_ELEMENTS = {"title", "textarea", "noscript", "noframes", "xmp", "iframe", "noembed"}
    HEAD_TAGS = {"base", "link", "meta", "noscript", "noframes", "script", "style", "template", "title"}
    RESOURCE_ATTRIBUTES = {"link": "href", "script": "src", "img": "src", "iframe": "src"}

    def __init__(self):
        super().__init__()
        self.phase = "before_head"
        self.template_depth = 0
        self.seen_resource = False
        self.declarations: list[tuple[list[str | None], list[str | None], bool, bool]] = []

    def handle_starttag(self, tag, attrs):
        if tag in self.EXTRA_TEXT_ELEMENTS:
            self.set_cdata_mode(tag)
        if not self.template_depth:
            if self.phase == "before_head" and tag == "head":
                self.phase = "in_head"
            elif self.phase == "before_head" and tag != "html":
                self.phase = "after_head"
            elif self.phase == "in_head" and tag not in self.HEAD_TAGS:
                self.phase = "after_head"
            if any(name == self.RESOURCE_ATTRIBUTES.get(tag) for name, _ in attrs):
                self.seen_resource = True
        if tag == "template":
            self.template_depth += 1
        if tag == "meta":
            names = [value for name, value in attrs if name == "name"]
            if any((value or "").lower() == "referrer" for value in names):
                contents = [value for name, value in attrs if name == "content"]
                in_head = self.phase == "in_head" and not self.template_depth
                self.declarations.append((names, contents, in_head, self.seen_resource))

    def handle_startendtag(self, tag, attrs):
        # A slash does not close a non-void HTML element.
        self.handle_starttag(tag, attrs)
        if tag in HTMLParser.CDATA_CONTENT_ELEMENTS:
            self.set_cdata_mode(tag)

    def handle_endtag(self, tag):
        if self.template_depth:
            if tag == "template":
                self.template_depth -= 1
        elif tag in ("head", "body", "html", "br"):
            self.phase = "after_head"

    def handle_data(self, data):
        if not self.template_depth and not self.cdata_elem and data.strip(" \t\r\n\f\ufeff"):
            self.phase = "after_head"


def check_referrer_policy(html: Path, source: str) -> str | None:
    parser = ReferrerPolicyParser()
    parser.feed(source)
    parser.close()
    if not parser.declarations:
        return "referrer policy missing"
    if len(parser.declarations) != 1:
        return "referrer policy must be declared exactly once"
    names, contents, in_head, after_resource = parser.declarations[0]
    if not in_head:
        return "referrer policy must be inside head"
    if after_resource:
        return "referrer policy appears after an external resource"
    expected = "strict-origin-when-cross-origin"
    if html.is_relative_to(PUBLIC) and html.relative_to(PUBLIC).as_posix() in NO_REFERRER_PAGES:
        expected = "no-referrer"
    if len(names) != 1 or contents != [expected]:
        return f"referrer policy must declare {expected} with a single name and content"
    return None


def check_html_security_policy() -> list[str]:
    errors: list[str] = []
    verification_file = "naver8cf28dd9c8569f7f73da84b1adf5a2fb.html"
    redirect_file = PUBLIC / "redirect" / "zigbang-inquiry.html"
    not_found_file = PUBLIC / "404.html"
    for html in sorted(REPO.glob("**/*.html")):
        if ".git" in html.parts or html.name == verification_file:
            continue
        relative = html.relative_to(REPO)
        source = html.read_text(encoding="utf-8", errors="ignore")
        charset = re.search(r"<meta\s+charset=[\"'][^\"']+[\"']\s*/?>", source, re.IGNORECASE)
        document_head = re.search(r"<head\b[^>]*>.*?</head\s*>", source, re.IGNORECASE | re.DOTALL)
        if not charset:
            errors.append(f"charset declaration missing: {relative}")
        elif len(source[:charset.start()].encode("utf-8")) >= 1024:
            errors.append(f"charset declaration is too late: {relative}")
        elif not document_head or charset.group(0) not in document_head.group(0):
            errors.append(f"charset declaration must be inside head: {relative}")
        referrer_error = check_referrer_policy(html, source)
        if referrer_error:
            errors.append(f"{referrer_error}: {relative}")
        if html == not_found_file:
            if "script-src 'none'" not in source or "form-action 'none'" not in source:
                errors.append(f"404 CSP missing or weakened: {relative}")
        elif html == redirect_file:
            if "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'" not in source:
                errors.append(f"redirect CSP missing or weakened: {relative}")
        else:
            expected = PAGE_CSP.get(html.relative_to(PUBLIC).as_posix()) if html.is_relative_to(PUBLIC) else None
            if expected is None:
                expected = ADMIN_CSP if html.parent == PUBLIC / "admin" else PUBLIC_CSP
                if html in {PUBLIC / "jamsilsari" / name for name in ("index.html", "listing.html")}:
                    expected = expected.replace("https://wcs.pstatic.net;", "https://wcs.pstatic.net https://dapi.kakao.com https://t1.kakaocdn.net;").replace("supabase.co ", "supabase.co https://dapi.kakao.com ")
            marker = f'<meta http-equiv="Content-Security-Policy" content="{expected}">'
            first_script = re.search(r"<script\b", source, re.IGNORECASE)
            first_external = re.search(
                r"<(?:script\b[^>]*\bsrc\s*=|link\b[^>]*\bhref\s*=|img\b[^>]*\bsrc\s*=|iframe\b[^>]*\bsrc\s*=)",
                source,
                re.IGNORECASE,
            )
            head = re.search(r"<head\b[^>]*>.*?</head\s*>", source, re.IGNORECASE | re.DOTALL)
            if marker not in source:
                errors.append(f"CSP missing or changed: {relative}")
            elif not head or marker not in head.group(0):
                errors.append(f"CSP must be inside head: {relative}")
            elif first_script and source.index(marker) > first_script.start():
                errors.append(f"CSP appears after a script: {relative}")
            if marker in source and first_external and source.index(marker) > first_external.start():
                errors.append(f"CSP appears after an external resource: {relative}")

        if re.search(r"\son[a-z]+\s*=", source, re.IGNORECASE):
            errors.append(f"inline event handler present: {relative}")
        if 'type="importmap"' in source:
            errors.append(f"inline importmap present: {relative}")
        for attrs, body in re.findall(r"<script\b([^>]*)>(.*?)</script\s*>", source, re.IGNORECASE | re.DOTALL):
            if re.search(r"\bsrc\s*=", attrs, re.IGNORECASE):
                continue
            script_type = re.search(r"\btype=[\"']([^\"']+)", attrs, re.IGNORECASE)
            if script_type and script_type.group(1).lower() == "application/ld+json":
                continue
            if body.strip():
                errors.append(f"executable inline script present: {relative}")
                break
    return errors


def check_public_market_reports() -> dict:
    values: dict[str, str] = {}
    env_path = Path("/opt/data/.env")
    try:
        env_lines = env_path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        return {"ok": False, "error": f"{type(exc).__name__}: public Supabase configuration unavailable"}
    for line in env_lines:
        if not line or line.lstrip().startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key in {"SUPABASE_URL", "SUPABASE_ANON_KEY"}:
            values[key] = value.strip().strip('"').strip("'")
    url = values.get("SUPABASE_URL", "").rstrip("/")
    anon_key = values.get("SUPABASE_ANON_KEY", "")
    if not url or not anon_key:
        return {"ok": False, "error": "public Supabase configuration unavailable"}
    query = urlencode({"select": "slug", "status": "eq.published", "limit": "1"})
    request = Request(
        f"{url}/rest/v1/market_reports?{query}",
        headers={"apikey": anon_key, "Authorization": f"Bearer {anon_key}"},
    )
    try:
        with urlopen(request, timeout=30) as response:
            rows = json.loads(response.read().decode("utf-8"))
            table = {"ok": response.status == 200, "status": response.status, "sample_rows": len(rows)}
            return {"ok": table["ok"], "tables": {"market_reports": table}}
    except Exception as exc:
        return {"ok": False, "error": f"{type(exc).__name__}: public market_reports probe failed"}


def check_supabase() -> dict:
    if os.environ.get("LOTTEREAL_PUBLIC_CONTENT_ONLY") == "1":
        return check_public_market_reports()
    helper = REPO / "scripts" / "lottereal_supabase.py"
    command = [sys.executable, str(helper), "health"]
    result = subprocess.run(command, text=True, capture_output=True, timeout=45)
    if result.returncode != 0:
        return {"ok": False, "error": result.stderr.strip()[:500]}
    data = json.loads(result.stdout)
    return {"ok": all(item.get("ok") for item in data.values()), "tables": data}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local-only', action='store_true', help='Run static checks without contacting Supabase.')
    args = parser.parse_args()
    public_content_only = os.environ.get("LOTTEREAL_PUBLIC_CONTENT_ONLY") == "1"
    link_errors = check_local_links(PUBLIC_CONTENT_HTML if public_content_only else None)
    js_errors = check_js_syntax(PUBLIC_CONTENT_JS if public_content_only else None)
    vendor_errors = check_vendor_integrity()
    security_policy_errors = check_html_security_policy()
    supabase = {"skipped": "local-only"} if args.local_only else check_supabase()
    report = {
        "ok": not link_errors and not js_errors and not vendor_errors and not security_policy_errors and (args.local_only or supabase.get("ok")),
        "link_errors": link_errors[:50],
        "js_errors": js_errors[:50],
        "vendor_errors": vendor_errors[:50],
        "security_policy_errors": security_policy_errors[:50],
        "supabase": supabase,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
