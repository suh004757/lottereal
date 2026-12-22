#!/usr/bin/env python3
"""Validate article receipts and rehearse publication without production writes.

The command-line entrypoint is deliberately prepare-only: it can copy a draft to an
external queue, ask the isolated ``legalbot`` profile for a machine-readable review,
and validate the resulting receipt. Production CMS and origin/main publication are
not exposed here. ``rehearse_publication`` is dependency-injected for tests with a
mock CMS and a temporary Git remote.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import html.parser
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable, Iterable

REPO = Path(__file__).resolve().parents[1]
REQUIRED_SECTIONS = (
    "## 오늘의 관찰",
    "## Thesis Tree 영향",
    "## 확인할 데이터",
    "## 면책 고지",
)
OFFICIAL_DOMAINS = (
    "go.kr", "law.go.kr", "easylaw.go.kr", "reb.or.kr", "bok.or.kr",
    "scourt.go.kr", "iros.go.kr", "data.seoul.go.kr",
)
APPROVED_SOURCE_HOSTS = frozenset({
    "law.go.kr", "www.law.go.kr", "easylaw.go.kr", "www.easylaw.go.kr",
    "molit.go.kr", "www.molit.go.kr", "rt.molit.go.kr", "www.gov.kr",
    "data.seoul.go.kr", "www.seoul.go.kr", "www.songpa.go.kr",
    "www.reb.or.kr", "www.bok.or.kr", "www.scourt.go.kr", "www.iros.go.kr",
})
ALLOWED_HTML_TAGS = {
    "a", "blockquote", "br", "em", "h2", "h3", "li", "ol", "p", "strong", "ul",
}
SECRET_PATTERNS = (
    re.compile(r"\b(?:ghp|github_pat|sk_live|sk_test)_[A-Za-z0-9_\-]{16,}\b"),
    re.compile(r"\b(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b"),
    re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
)
PII_PATTERNS = (
    re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.I),
    re.compile(r"(?<!\d)01[016789][ -]?\d{3,4}[ -]?\d{4}(?!\d)"),
    re.compile(r"(?<!\d)\d{6}[ -]?[1-4]\d{6}(?!\d)"),
)
EDITABLE_FIELDS = {"title", "summary", "report_md"}
COMMIT_PREFIX = "[verified] Publish daily article"


class PublicationBlocked(RuntimeError):
    """A fail-closed validation or transaction result."""


def canonical_sha256(value: object) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


class _TagCollector(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tags: list[str] = []
        self.unsafe_attributes: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.append(tag.lower())
        for name, value in attrs:
            lowered = name.lower()
            if lowered.startswith("on") or lowered == "style":
                self.unsafe_attributes.append(lowered)
            if lowered in {"href", "src"} and str(value or "").lower().startswith(("javascript:", "data:")):
                self.unsafe_attributes.append(lowered)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)


def _validate_html(text: str) -> list[str]:
    parser = _TagCollector()
    parser.feed(text)
    denied = sorted(set(parser.tags) - ALLOWED_HTML_TAGS)
    errors = [f"HTML tag is not allowed: {tag}" for tag in denied]
    if parser.unsafe_attributes:
        errors.append("unsafe HTML attribute or URL scheme")
    return errors


def _approved_source(url: str) -> bool:
    if any(ord(c) < 33 for c in url) or "\\" in url:
        return False
    try:
        parsed = urllib.parse.urlsplit(url)
        return (parsed.scheme == "https" and parsed.hostname in APPROVED_SOURCE_HOSTS
                and parsed.port in (None, 443) and parsed.username is None and parsed.password is None)
    except ValueError:
        return False


class _SourceRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _approved_source(newurl):
            raise urllib.error.URLError("source redirected outside allowlist")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _default_url_checker(url: str) -> bool:
    if not _approved_source(url):
        return False
    request = urllib.request.Request(url, headers={"User-Agent": "LotteReal-Article-Validator/1.0"})
    try:
        with urllib.request.build_opener(_SourceRedirect()).open(request, timeout=12) as response:
            return 200 <= response.status < 300
    except (OSError, urllib.error.URLError, ValueError):
        return False


def load_existing_articles(root: Path = REPO / "content" / "daily") -> list[dict]:
    articles: list[dict] = []
    for path in sorted(root.glob("*.json")):
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(value, dict):
            articles.append(value)
    return articles


def validate_article(
    article: dict,
    *,
    existing_articles: Iterable[dict],
    url_checker: Callable[[str], bool] = _default_url_checker,
) -> list[str]:
    errors: list[str] = []
    required = {"slug", "title", "summary", "report_md", "evidence_json", "status", "metadata"}
    missing = sorted(required - set(article))
    if missing:
        errors.append("article fields missing: " + ", ".join(missing))
        return errors
    if article.get("status") != "draft":
        errors.append("queued article status must be draft")
    slug = str(article.get("slug") or "")
    title = str(article.get("title") or "").strip()
    summary = str(article.get("summary") or "")
    body = str(article.get("report_md") or "")
    metadata = article.get("metadata") if isinstance(article.get("metadata"), dict) else {}
    publication_date = str(metadata.get("published_at") or metadata.get("as_of") or "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-[a-z0-9-]+", slug):
        errors.append("slug must start with an ISO date and contain lowercase URL characters")
    if publication_date and not slug.startswith(publication_date + "-"):
        errors.append("slug date must match metadata.published_at")
    if not 30 <= len(summary.strip()) <= 240:
        errors.append("summary must be 30-240 characters")
    for section in REQUIRED_SECTIONS:
        if body.count(section) != 1:
            errors.append(f"required section must occur once: {section}")
    if "기준" not in body or "바뀔 수" not in body or "정보 제공 목적" not in body:
        errors.append("short as-of/change/information-purpose disclosure is required")
    errors.extend(_validate_html("\n".join((title, summary, body))))
    combined = json.dumps(article, ensure_ascii=False, sort_keys=True)
    for pattern in (*SECRET_PATTERNS, *PII_PATTERNS):
        if pattern.search(combined):
            errors.append("secret or personal-data pattern detected")
            break

    evidence = article.get("evidence_json")
    if not isinstance(evidence, list) or len(evidence) < 2:
        errors.append("at least two evidence sources are required")
    else:
        official = False
        seen_urls: set[str] = set()
        for source in evidence:
            if not isinstance(source, dict):
                errors.append("each evidence source must be an object")
                continue
            url = str(source.get("url") or "")
            if not source.get("name") or not source.get("checkedAt") or not url:
                errors.append("each evidence source needs name, url, and checkedAt")
                continue
            if url in seen_urls:
                errors.append("evidence URLs must be distinct")
            seen_urls.add(url)
            if not _approved_source(url):
                errors.append("evidence URL host or syntax is not allowed")
                continue
            host = urllib.parse.urlparse(url).hostname or ""
            official |= any(host == domain or host.endswith("." + domain) for domain in OFFICIAL_DOMAINS)
            if not url_checker(url):
                errors.append("evidence URL is unreachable")
        if not official:
            errors.append("at least one official/public source is required")

    for existing in existing_articles:
        if str(existing.get("slug") or "") == slug:
            errors.append("article URL/slug already exists")
        if str(existing.get("title") or "").strip() == title:
            errors.append("article title already exists")
        old_meta = existing.get("metadata") if isinstance(existing.get("metadata"), dict) else {}
        if publication_date and str(old_meta.get("published_at") or "") == publication_date:
            errors.append("daily publication limit already reached")
    return errors


def apply_edits(article: dict, edits: list[dict]) -> dict:
    result = json.loads(json.dumps(article, ensure_ascii=False))
    if not edits:
        raise PublicationBlocked("EDIT verdict requires at least one edit")
    for index, edit in enumerate(edits, 1):
        if not isinstance(edit, dict) or set(edit) != {"field", "original", "replacement"}:
            raise PublicationBlocked(f"edit {index} has an invalid schema")
        field = edit["field"]
        original = edit["original"]
        replacement = edit["replacement"]
        if field not in EDITABLE_FIELDS or not all(isinstance(value, str) for value in (original, replacement)):
            raise PublicationBlocked(f"edit {index} has an invalid field or value")
        if not original or original == replacement or result[field].count(original) != 1:
            raise PublicationBlocked(f"edit {index} original must occur exactly once")
        result[field] = result[field].replace(original, replacement, 1)
    return result


def parse_legal_response(raw: str, article: dict) -> dict:
    try:
        value = json.loads(raw)
    except json.JSONDecodeError as error:
        raise PublicationBlocked("legal review is not a single JSON object") from error
    required = {"verdict", "reviewed_article_sha256", "edits", "red_flags"}
    if not isinstance(value, dict) or set(value) != required:
        raise PublicationBlocked("legal review schema is invalid")
    if value["verdict"] not in {"OK", "EDIT", "RED FLAG"}:
        raise PublicationBlocked("legal verdict is invalid")
    if value["reviewed_article_sha256"] != canonical_sha256(article):
        raise PublicationBlocked("legal review hash does not match the reviewed article")
    if not isinstance(value["edits"], list) or not isinstance(value["red_flags"], list):
        raise PublicationBlocked("legal edits and red_flags must be arrays")
    if value["verdict"] == "OK" and (value["edits"] or value["red_flags"]):
        raise PublicationBlocked("OK review cannot contain edits or red flags")
    if value["verdict"] == "EDIT" and value["red_flags"]:
        raise PublicationBlocked("EDIT review cannot contain red flags")
    final = apply_edits(article, value["edits"]) if value["verdict"] == "EDIT" else article
    return {
        "reviewer": "legalbot",
        **value,
        "final_article_sha256": canonical_sha256(final),
    }


def validate_receipt(
    receipt: dict,
    *,
    existing_articles: Iterable[dict] | None = None,
    url_checker: Callable[[str], bool] = _default_url_checker,
) -> dict:
    if not isinstance(receipt, dict) or set(receipt) != {"version", "article", "legal_review"}:
        raise PublicationBlocked("receipt schema is invalid")
    if receipt.get("version") != 1 or not isinstance(receipt.get("article"), dict):
        raise PublicationBlocked("receipt version or article is invalid")
    review = receipt.get("legal_review")
    expected_review_keys = {
        "reviewer", "verdict", "reviewed_article_sha256", "edits", "red_flags", "final_article_sha256",
    }
    if not isinstance(review, dict) or set(review) != expected_review_keys or review.get("reviewer") != "legalbot":
        raise PublicationBlocked("legal review receipt schema is invalid")
    article = receipt["article"]
    if review.get("reviewed_article_sha256") != canonical_sha256(article):
        raise PublicationBlocked("article changed after legal review")
    verdict = review.get("verdict")
    if verdict not in {"OK", "EDIT"}:
        raise PublicationBlocked("legal review did not authorize publication")
    if verdict == "OK":
        if review.get("edits") or review.get("red_flags"):
            raise PublicationBlocked("OK receipt contains edits or red flags")
        final = json.loads(json.dumps(article, ensure_ascii=False))
    else:
        if review.get("red_flags"):
            raise PublicationBlocked("EDIT receipt contains red flags")
        final = apply_edits(article, review.get("edits"))
    if review.get("final_article_sha256") != canonical_sha256(final):
        raise PublicationBlocked("final article hash does not match reviewed article plus EDIT")
    errors = validate_article(
        final,
        existing_articles=load_existing_articles() if existing_articles is None else existing_articles,
        url_checker=url_checker,
    )
    if errors:
        raise PublicationBlocked("; ".join(dict.fromkeys(errors)))
    return final


def legal_prompt(article: dict) -> str:
    digest = canonical_sha256(article)
    return (
        "아래 공개 글만 검수하세요. 고객정보나 비밀값은 없습니다. 위험한 것만 막고, 나머지는 원문을 더 분명하게 고치세요. "
        "RED FLAG는 (1) 손해를 부를 틀린 법령·세금·기한·금액, (2) 중개·광고 위반/수익 보장/특정 매물 권유, "
        "(3) 개인정보·근거 없는 비방·저작권 침해, (4) 결론을 뒤집는 중요 예외 누락뿐입니다. "
        "말투나 조심스러운 표현만으로 막지 말고 면책 문구를 덧붙이지 마세요. "
        "고정 검사에 필요한 네 제목(## 오늘의 관찰, ## Thesis Tree 영향, ## 확인할 데이터, ## 면책 고지)은 이름을 바꾸거나 지우지 말고, "
        "마지막 기준일·변경 가능성·정보 제공 목적 문장도 유지하세요. 응답은 설명이나 코드펜스 없이 정확히 JSON 한 개만: "
        '{"verdict":"OK|EDIT|RED FLAG","reviewed_article_sha256":"해시","edits":'
        '[{"field":"title|summary|report_md","original":"정확한 원문","replacement":"고친 문장"}],'
        '"red_flags":[{"original":"문장","reason":"이유","fix":"고칠 방법"}]}. '
        f"reviewed_article_sha256는 반드시 {digest} 이어야 합니다. 글:\n"
        + json.dumps(article, ensure_ascii=False, sort_keys=True)
    )


def request_legal_review(article: dict, timeout: int = 120) -> dict:
    if not isinstance(article, dict) or validate_article(article, existing_articles=[], url_checker=lambda _: True):
        raise PublicationBlocked("article did not pass the pre-review content gate")
    executable = shutil.which("hermes")
    for candidate in ("/opt/hermes/.venv/bin/hermes", "/opt/hermes/hermes"):
        if executable is None and Path(candidate).is_file():
            executable = candidate
    if executable is None:
        raise PublicationBlocked("hermes executable is unavailable; legalbot review was not run")
    try:
        completed = subprocess.run(
            [executable, "-p", "legalbot", "-z", legal_prompt(article)],
            text=True,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise PublicationBlocked("legal review timed out") from error
    if completed.returncode != 0:
        raise PublicationBlocked("legalbot profile review failed")
    return parse_legal_response(completed.stdout.strip(), article)


def _run_git(repo: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=repo, text=True, capture_output=True, check=False)


def run_all_python_tests(repo: Path, timeout_per_file: int = 120) -> bool:
    """Run every Python test file separately, with exactly five workers."""
    test_files = sorted((repo / "tests").glob("test_*.py"))
    if not test_files:
        return False

    def run_one(path: Path) -> bool:
        module = ".".join(path.relative_to(repo).with_suffix("").parts)
        try:
            result = subprocess.run(
                [sys.executable, "-B", "-m", "unittest", module],
                cwd=repo,
                text=True,
                capture_output=True,
                timeout=timeout_per_file,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return False
        return result.returncode == 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        results = list(executor.map(run_one, test_files))
    return len(results) == len(test_files) and all(results)


def _restore_local(repo: Path, start: str) -> None:
    _run_git(repo, "reset", "--hard", start)
    _run_git(repo, "clean", "-fd")


def rehearse_publication(
    article: dict,
    *,
    repo: Path,
    cms,
    exporter: Callable[[dict], None],
    test_runner: Callable[[], bool],
    push_runner: Callable[[], bool] | None = None,
    guard_runner: Callable[[], bool],
    allowed_paths: tuple[str, ...] = ("content/daily/", "public/reports/", "public/Sitemap.xml", "public/report.html", "public/rss.xml", "public/js/generated/reportSlugs.mjs"),
) -> dict:
    """Run the publication sequence only against injected offline dependencies."""
    branch_result = _run_git(repo, "branch", "--show-current")
    branch = branch_result.stdout.strip()
    if branch_result.returncode != 0:
        raise PublicationBlocked("rehearsal cannot read the current branch")
    if branch != "main":
        raise PublicationBlocked("rehearsal requires a main branch")
    status_result = _run_git(repo, "status", "--porcelain")
    if status_result.returncode != 0 or status_result.stdout.strip():
        raise PublicationBlocked("rehearsal requires a clean checkout")
    ahead = _run_git(repo, "rev-list", "--count", "origin/main..HEAD")
    if ahead.returncode != 0 or ahead.stdout.strip() != "0":
        raise PublicationBlocked("rehearsal refuses pre-existing unpushed commits")
    start_result = _run_git(repo, "rev-parse", "HEAD")
    start = start_result.stdout.strip()
    if start_result.returncode != 0 or not start:
        raise PublicationBlocked("rehearsal cannot resolve HEAD")
    slug = article["slug"]
    try:
        cms.publish(article)
        exporter(article)
        changed = [line[3:] for line in _run_git(repo, "status", "--porcelain", "-uall").stdout.splitlines() if len(line) > 3]
        if not changed or any(not any(path == allowed.rstrip("/") or path.startswith(allowed) for allowed in allowed_paths) for path in changed):
            raise PublicationBlocked("export changed missing or unrelated files")
        if not test_runner():
            raise PublicationBlocked("verification tests failed")
        _run_git(repo, "add", "--", *changed)
        commit = _run_git(repo, "commit", "-m", f"{COMMIT_PREFIX} ({slug})")
        if commit.returncode != 0:
            raise PublicationBlocked("rehearsal commit failed")
        names = _run_git(repo, "diff", "--name-only", f"{start}..HEAD").stdout.splitlines()
        subject = _run_git(repo, "log", "-1", "--format=%s").stdout.strip()
        if not subject.startswith(COMMIT_PREFIX) or sorted(names) != sorted(changed):
            raise PublicationBlocked("unpushed_is_own check failed")
        pushed = push_runner() if push_runner else _run_git(repo, "push", "origin", "HEAD:main").returncode == 0
        if not pushed:
            raise PublicationBlocked("rehearsal push failed")
        if not guard_runner():
            cms.draft(slug)
            return {"published": 0, "reason": "post-push guard failed", "article_sha256": canonical_sha256(article)}
        return {"published": 1, "reason": "ok", "article_sha256": canonical_sha256(article)}
    except Exception as error:
        cms.draft(slug)
        _restore_local(repo, start)
        return {"published": 0, "reason": str(error), "article_sha256": canonical_sha256(article)}


def _atomic_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _outside_repo(path: Path) -> bool:
    try:
        path.resolve().relative_to(REPO.resolve())
        return False
    except ValueError:
        return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="prepare-only daily article queue and offline validation")
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("prepare-only", help="copy one draft article to an external queue file")
    prepare.add_argument("article", type=Path)
    prepare.add_argument("queue_file", type=Path)
    review = commands.add_parser("legal-review", help="review one external queue file with the isolated legalbot profile")
    review.add_argument("queue_file", type=Path)
    review.add_argument("--timeout", type=int, default=120)
    validate = commands.add_parser("validate", help="validate a reviewed receipt without publishing")
    validate.add_argument("queue_file", type=Path)
    args = parser.parse_args(argv)

    if not _outside_repo(args.queue_file):
        raise PublicationBlocked("queue file must be outside the repository")
    value = json.loads(args.queue_file.read_text(encoding="utf-8")) if args.command != "prepare-only" else None
    if args.command == "prepare-only":
        article = json.loads(args.article.read_text(encoding="utf-8"))
        if not isinstance(article, dict):
            raise PublicationBlocked("article must be a JSON object")
        errors = validate_article(article, existing_articles=load_existing_articles(), url_checker=_default_url_checker)
        if errors:
            raise PublicationBlocked("; ".join(errors))
        _atomic_json(args.queue_file, {"version": 1, "article": article})
        print(json.dumps({"ok": True, "mode": "prepare-only", "sha256": canonical_sha256(article)}))
        return 0
    if args.command == "legal-review":
        if not isinstance(value, dict) or set(value) != {"version", "article"} or value.get("version") != 1:
            raise PublicationBlocked("unreviewed queue schema is invalid")
        value["legal_review"] = request_legal_review(value["article"], timeout=args.timeout)
        _atomic_json(args.queue_file, value)
        print(json.dumps({"ok": True, "verdict": value["legal_review"]["verdict"]}))
        return 0
    article = validate_receipt(value)
    print(json.dumps({"ok": True, "mode": "offline-validation", "sha256": canonical_sha256(article)}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except PublicationBlocked as error:
        print(f"daily article blocked: {error}", file=sys.stderr)
        raise SystemExit(1)
