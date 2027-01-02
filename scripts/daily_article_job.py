#!/usr/bin/env python3
"""Validate, legally review, and publish one daily article transactionally."""
from __future__ import annotations

import argparse
import concurrent.futures
import contextlib
import datetime
import fcntl
import hashlib
import html.parser
import http.cookiejar
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Callable, Iterable
from zoneinfo import ZoneInfo

try:
    from scripts.lottereal_supabase import load_env, supabase_request, upsert_report, validate_report_copy
except ModuleNotFoundError:  # direct ``python scripts/daily_article_job.py`` execution
    from lottereal_supabase import load_env, supabase_request, upsert_report, validate_report_copy

REPO = Path(__file__).resolve().parents[1]
REQUIRED_SECTIONS = (
    "## 자료와 한계",
)
APPROVED_SOURCE_DOMAINS = (
    "go.kr", "gov.kr", "reb.or.kr", "bok.or.kr", "khug.or.kr", "fss.or.kr", "kfb.or.kr",
    "korea.kr", "realtyprice.kr", "kict.re.kr", "lh.or.kr", "i-sh.co.kr", "applyhome.co.kr",
)
OFFICIAL_DOMAINS = APPROVED_SOURCE_DOMAINS
ROLLED_BACK = "-rolled-back-"
DAILY_ARTICLE_LIMIT = 2  # a second article only when news breaks the same day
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
MAX_PHASE_SECONDS = 60 * 60  # combined prepare and publish budget
# Python and Node test files share one concurrent timeout window.
PREPARE_STEP_TIMEOUTS = {
    "article_sources": 60,
    "legal_review": 600,
    "test_files": 950,
    "maintenance": 90,
}
PUBLISH_STEP_TIMEOUTS = {
    "preflight": 120,
    "cms": 90,
    "export": 120,
    "push": 90,
    "post_push_guard": 900,
    "public_url": 45,
    "rollback": 450,
}
ALLOWED_EXPORT_PATHS = (
    "public/reports/", "public/Sitemap.xml", "public/report.html", "public/rss.xml",
    "public/js/generated/reportSlugs.mjs", "public/index.html", "public/disputes.html",
    "public/songpa-market-report.html", "public/jamsil-market-report.html",
    "public/gangnam-office-report.html", "public/apartments/",
)


class PublicationBlocked(RuntimeError):
    """A fail-closed validation or transaction result."""


class PhaseTimedOut(TimeoutError):
    pass


@contextlib.contextmanager
def _phase_limit(seconds: int, recovery_seconds: int = 0):
    """CLI wall-clock ceiling, including repeated network calls."""
    def expired(_signum, _frame):
        nonlocal recovery_seconds
        if recovery_seconds:
            signal.setitimer(signal.ITIMER_REAL, recovery_seconds)
            recovery_seconds = 0
        raise PhaseTimedOut("article job exceeded its time budget")

    previous = signal.signal(signal.SIGALRM, expired)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


class RemoteCommitState(Enum):
    PRESENT = "present"
    ABSENT = "absent"
    UNKNOWN = "unknown"


class PublicURLState(Enum):
    PRESENT = "present"
    ABSENT = "absent"
    UNKNOWN = "unknown"


def path_allowed(path: str, allowed_paths: Iterable[str] = ALLOWED_EXPORT_PATHS) -> bool:
    normalized = path.replace("\\", "/")
    if normalized.startswith("/") or any(part in ("", ".", "..") for part in normalized.split("/")):
        return False
    return any(normalized == allowed.rstrip("/") or normalized.startswith(allowed) for allowed in allowed_paths)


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
        host = parsed.hostname or ""
        approved = any(host == domain or host.endswith("." + domain) for domain in APPROVED_SOURCE_DOMAINS)
        return (parsed.scheme == "https" and approved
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
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), _SourceRedirect(),
    )
    for attempt in range(2):
        try:
            with opener.open(request, timeout=6) as response:
                return 200 <= response.status < 300
        except (TimeoutError, urllib.error.URLError) as error:
            timed_out = isinstance(error, TimeoutError) or isinstance(getattr(error, "reason", None), TimeoutError)
            if not timed_out or attempt:
                return False
        except (OSError, ValueError):
            return False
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


def is_revision(article: dict, today: str) -> bool:
    """A rewrite of a live article keeps its URL and first date and carries today's modified_at."""
    metadata = article.get("metadata")
    return isinstance(metadata, dict) and metadata.get("modified_at") == today


def validate_article(
    article: dict,
    *,
    existing_articles: Iterable[dict],
    url_checker: Callable[[str], bool] = _default_url_checker,
    today: str | None = None,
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
    today = today or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    required_metadata = {"content_type", "content_topics", "neighborhood", "as_of", "published_at"}
    missing_metadata = sorted(required_metadata - set(metadata))
    if missing_metadata:
        errors.append("metadata fields missing: " + ", ".join(missing_metadata))
    revising = is_revision(article, today)
    if metadata.get("as_of") != today or (metadata.get("published_at") != today and not revising):
        errors.append("metadata.as_of and metadata.published_at must equal today in KST")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-[a-z0-9-]+", slug):
        errors.append("slug must start with an ISO date and contain lowercase URL characters")
    if publication_date and not slug.startswith(publication_date + "-"):
        errors.append("slug date must match metadata.published_at")
    errors.extend(validate_report_copy(article))
    for section in REQUIRED_SECTIONS:
        if body.count(section) != 1:
            errors.append(f"required section must occur once: {section}")
    if "기준" not in body or not any(phrase in body for phrase in ("바뀔 수", "달라질 수", "틀릴 수")) or "정보 제공" not in body:
        errors.append("short as-of/change/information-purpose disclosure is required")
    errors.extend(_validate_html("\n".join((title, summary, body))))
    combined = json.dumps(article, ensure_ascii=False, sort_keys=True)
    for pattern in (*SECRET_PATTERNS, *PII_PATTERNS):
        if pattern.search(combined):
            errors.append("secret or personal-data pattern detected")
            break

    evidence = article.get("evidence_json")
    if not isinstance(evidence, list) or not 2 <= len(evidence) <= 12:
        errors.append("two to twelve evidence sources are required")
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

    existing_articles = list(existing_articles)
    if revising:
        if existing_articles and not any(row.get("slug") == slug for row in existing_articles):
            errors.append("the article to revise does not exist")
        existing_articles = [row for row in existing_articles if row.get("slug") != slug]
    for existing in existing_articles:
        if str(existing.get("slug") or "") == slug:
            errors.append("article URL/slug already exists")
        if str(existing.get("title") or "").strip() == title:
            errors.append("article title already exists")
    same_day = sum(
        1 for existing in existing_articles
        if isinstance(existing.get("metadata"), dict)
        and str(existing["metadata"].get("published_at") or "") == publication_date
    )
    if publication_date and not revising and same_day >= DAILY_ARTICLE_LIMIT:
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
    if len(value["edits"]) > 5 or len(value["red_flags"]) > 5:
        raise PublicationBlocked("legal review may identify at most 5 sentences")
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
        "아래 공개 글만 검수하세요. 고객정보나 비밀값은 없습니다. 틀리거나 오해할 문장만 최대 5개 고치세요. "
        "RED FLAG는 (1) 손해를 부를 틀린 법령·세금·기한·금액, (2) 중개·광고 위반/수익 보장/특정 매물 권유, "
        "(3) 개인정보·근거 없는 비방·저작권 침해, (4) 결론을 뒤집는 중요 예외 누락뿐입니다. "
        "문제없는 문장, 말투나 조심스러운 표현은 고치지 말고 면책 문구를 덧붙이지 마세요. "
        "제목·요약은 사실이 틀렸을 때만 고치고, 구체적인 장소·그대로 쓸 질문·[1] 같은 출처 번호·결론은 유지하세요. "
        "글의 소제목은 이름을 바꾸거나 지우지 말고, 우리 의견이나 예측이라고 밝힌 문장은 매수·매도 권유나 수익 보장이 아니면 그대로 두며, "
        "마지막 기준일·변경 가능성·정보 제공 목적 문장도 유지하세요. 응답은 설명이나 코드펜스 없이 정확히 JSON 한 개만: "
        '{"verdict":"OK|EDIT|RED FLAG","reviewed_article_sha256":"해시","edits":'
        '[{"field":"title|summary|report_md","original":"정확한 원문","replacement":"고친 문장"}],'
        '"red_flags":[{"original":"정확한 원문 문장","reason":"이유","fix":"원문 자리에 그대로 넣을 완성 문장"}]}. '
        "fix에는 고치라는 설명이 아니라 독자가 읽을 완성 문장만 쓰세요. "
        f"reviewed_article_sha256는 반드시 {digest} 이어야 합니다. 글:\n"
        + json.dumps(article, ensure_ascii=False, sort_keys=True)
    )


def article_writing_prompt(today: str) -> str:
    """Return the quality contract used by the separately scheduled writing step."""
    return f"""{today} KST 기준 롯데부동산 일일 글 1개를 작성하세요.
기준 글은 2026-12-15-songpa-restaurant-lease-before-deposit입니다.
- 송파·잠실에서만 의미 있는 사실을 1개 이상 넣으세요(담당 부서, 일정, 금액, 지역 규정 중 하나).
- 독자가 그대로 쓸 수 있는 질문 문장이나 확인 순서를 넣고, 무엇을 들고 어디에 가는지 쓰세요.
- 본문 문장에 [1], [2]처럼 출처 번호를 붙이세요.
- 관련 롯데부동산 글이나 페이지의 내부 링크를 1개 이상 넣으세요.
- 날짜가 있는 시의성 있는 소재를 우선하세요.
- 지역 이름만 빼면 전국 어디서나 통하는 글은 버리세요.
- 구성과 소제목은 주제에 맞게 정하고, 마지막 소제목만 ## 자료와 한계로 쓰세요.
metadata에는 content_type, content_topics, neighborhood, as_of, published_at을 넣고 두 날짜는 {today}로 쓰세요."""


def request_legal_review(article: dict, timeout: int = PREPARE_STEP_TIMEOUTS["legal_review"]) -> dict:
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
            env={
                key: value for key, value in os.environ.items()
                if not key.upper().startswith(("SUPABASE", "GITHUB"))
            },
        )
    except subprocess.TimeoutExpired as error:
        raise PublicationBlocked("legal review timed out") from error
    if completed.returncode != 0:
        raise PublicationBlocked("legalbot profile review failed")
    return parse_legal_response(completed.stdout.strip(), article)


def _apply_red_flags(article: dict, flags: list[dict]) -> dict:
    if not flags or len(flags) > 5:
        raise PublicationBlocked("RED FLAG must identify 1-5 sentences")
    result = json.loads(json.dumps(article, ensure_ascii=False))
    for index, flag in enumerate(flags, 1):
        if not isinstance(flag, dict) or set(flag) != {"original", "reason", "fix"}:
            raise PublicationBlocked(f"red flag {index} has an invalid schema")
        original, replacement = flag["original"], flag["fix"]
        if not all(isinstance(value, str) and value for value in (original, flag["reason"], replacement)):
            raise PublicationBlocked(f"red flag {index} has an invalid value")
        matches = [field for field in EDITABLE_FIELDS if result[field].count(original)]
        count = sum(result[field].count(original) for field in matches)
        if count != 1 or original == replacement:
            raise PublicationBlocked(f"red flag {index} sentence must occur exactly once")
        field = matches[0]
        result[field] = result[field].replace(original, replacement, 1)
    return result


def review_article(article: dict, *, reviewer: Callable[[dict], dict] = request_legal_review) -> tuple[dict, list[str]]:
    """Apply a strict review, allowing one fresh review after exact RED fixes."""
    current = json.loads(json.dumps(article, ensure_ascii=False))
    verdicts: list[str] = []
    for attempt in range(2):
        response = reviewer(current)
        required = {"reviewer", "verdict", "reviewed_article_sha256", "edits", "red_flags", "final_article_sha256"}
        if not isinstance(response, dict) or set(response) != required:
            raise PublicationBlocked("legal reviewer returned an invalid parsed response")
        if response["reviewed_article_sha256"] != canonical_sha256(current):
            raise PublicationBlocked("legal review hash does not match the reviewed article")
        verdict = response["verdict"]
        verdicts.append(verdict)
        if verdict == "OK":
            return current, verdicts
        if verdict == "EDIT":
            return apply_edits(current, response["edits"]), verdicts
        if verdict != "RED FLAG":
            raise PublicationBlocked("legal verdict is invalid")
        if attempt:
            raise PublicationBlocked("second RED FLAG blocks publication for the day")
        current = _apply_red_flags(current, response["red_flags"])
    raise PublicationBlocked("legal review did not authorize publication")


def _run_git(repo: Path, *args: str) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            ["git", *args], cwd=repo, text=True, capture_output=True, check=False,
            timeout=PUBLISH_STEP_TIMEOUTS["push" if args[0] == "push" else "preflight"],
        )
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(["git", *args], 124, "", "git command timed out")


def run_all_test_files(repo: Path, timeout_per_file: int = PREPARE_STEP_TIMEOUTS["test_files"]) -> bool:
    """Run each Python/Node test independently within one shared time window."""
    python_files = sorted((repo / "tests").glob("test_*.py"))
    node_files = sorted((repo / "tests").glob("*.mjs"))
    test_files = [("python", path) for path in python_files] + [("node", path) for path in node_files]
    if not test_files:
        return False

    deadline = time.monotonic() + timeout_per_file

    def run_one(item: tuple[str, Path]) -> bool:
        kind, path = item
        command = (
            [sys.executable, "-B", "-m", "unittest", ".".join(path.relative_to(repo).with_suffix("").parts)]
            if kind == "python" else ["node", "--test", str(path)]
        )
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        try:
            result = subprocess.run(
                command,
                cwd=repo,
                text=True,
                capture_output=True,
                timeout=remaining,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return False
        return result.returncode == 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        results = list(executor.map(run_one, test_files))
    for (_kind, path), passed in zip(test_files, results):
        if not passed:
            print(f"verification failed: {path.name}", file=sys.stderr)
    return len(results) == len(test_files) and all(results)


def run_all_python_tests(repo: Path, timeout_per_file: int = 300) -> bool:
    """Backward-compatible Python-only runner used by older callers."""
    test_files = sorted((repo / "tests").glob("test_*.py"))
    if not test_files:
        return False

    def run_one(path: Path) -> bool:
        module = ".".join(path.relative_to(repo).with_suffix("").parts)
        try:
            result = subprocess.run(
                [sys.executable, "-B", "-m", "unittest", module], cwd=repo,
                text=True, capture_output=True, timeout=timeout_per_file, check=False,
            )
        except subprocess.TimeoutExpired:
            return False
        return result.returncode == 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        return all(executor.map(run_one, test_files))


def run_all_verification(repo: Path) -> bool:
    tests_ok = run_all_test_files(repo)
    maintenance_env = os.environ.copy()
    maintenance_env["LOTTEREAL_PUBLIC_CONTENT_ONLY"] = "1"
    maintenance = subprocess.run(
        [sys.executable, "scripts/maintenance_check.py"], cwd=repo, capture_output=True, text=True,
        timeout=PREPARE_STEP_TIMEOUTS["maintenance"], check=False, env=maintenance_env,
    )
    return tests_ok and maintenance.returncode == 0


@dataclass
class SupabaseCMS:
    env: dict[str, str]

    def existing_articles(self, _day: str) -> list[dict]:
        rows = self._read_all("slug,title,status,metadata", "CMS duplicate check failed")
        # Our own cancelled attempts must not block a corrected retry on the same day.
        return [row for row in rows if not (row.get("status") == "draft" and ROLLED_BACK in str(row.get("slug") or ""))]

    def publish(self, article: dict) -> None:
        payload = json.loads(json.dumps(article, ensure_ascii=False))
        payload["status"] = "published"
        try:
            status, _rows = upsert_report(payload, self.env, overwrite=False)
        except Exception as error:
            if "HTTP 409" in str(error):
                raise PublicationBlocked("CMS slug already exists; existing article was not changed") from error
            # A dropped response is ambiguous. Reconcile the exact row before
            # deciding whether this process completed the insert.
            quoted = urllib.parse.quote(str(payload["slug"]), safe="")
            try:
                read_status, rows = supabase_request(
                    "GET", "market_reports", self.env,
                    query=("?select=slug,title,summary,report_md,evidence_json,status,metadata"
                           f"&slug=eq.{quoted}&limit=2"),
                )
            except Exception as read_error:
                raise PublicationBlocked(
                    "CMS publication outcome is unknown; no automatic draft rollback was attempted"
                ) from read_error
            if read_status == 200 and isinstance(rows, list) and len(rows) == 1:
                expected = {key: payload[key] for key in (
                    "slug", "title", "summary", "report_md", "evidence_json", "status", "metadata",
                )}
                actual = {key: rows[0].get(key) for key in expected}
                if actual == expected:
                    return
            raise PublicationBlocked("CMS insert failed without publishing this exact article") from error
        if status not in (200, 201):
            raise PublicationBlocked("CMS publication failed")

    def draft(self, slug: str) -> None:
        quoted = urllib.parse.quote(slug, safe="")
        status, _rows = supabase_request(
            "PATCH", "market_reports", self.env,
            {"status": "draft", "slug": f"{slug}{ROLLED_BACK}{int(time.time())}"}, query=f"?slug=eq.{quoted}",
        )
        if status not in (200, 204):
            raise PublicationBlocked("CMS draft rollback failed")

    def published_reports(self) -> list[dict]:
        fields = "slug,title,summary,report_md,evidence_json,metadata,created_at,updated_at,status"
        return self._read_all(fields, "CMS export read failed", "&status=eq.published")

    def _read_all(self, fields: str, error: str, filters: str = "") -> list[dict]:
        rows: list[dict] = []
        page_size = 1000
        for offset in range(0, 1_000_000, page_size):
            status, page = supabase_request(
                "GET", "market_reports", self.env,
                query=f"?select={fields}{filters}&order=created_at.desc,slug.asc&limit={page_size}&offset={offset}",
            )
            if status != 200 or not isinstance(page, list):
                raise PublicationBlocked(error)
            rows.extend(page)
            if len(page) < page_size:
                return rows
        raise PublicationBlocked(f"{error}: pagination safety limit reached")


class RevisionCMS(SupabaseCMS):
    """Replace the text of one live article, and put the old text back if publishing fails."""

    FIELDS = ("title", "summary", "report_md", "evidence_json", "metadata")

    def _replace(self, slug: str, values: dict, extra: str = "") -> bool:
        status, rows = supabase_request(
            "PATCH", "market_reports", self.env, {key: values[key] for key in self.FIELDS},
            query=f"?slug=eq.{urllib.parse.quote(slug, safe='')}&status=eq.published{extra}",
        )
        return status == 200 and isinstance(rows, list) and len(rows) == 1

    def publish(self, article: dict) -> None:
        slug = str(article["slug"])
        status, rows = supabase_request(
            "GET", "market_reports", self.env,
            query=(f"?select=slug,updated_at,{','.join(self.FIELDS)}"
                   f"&slug=eq.{urllib.parse.quote(slug, safe='')}&status=eq.published&limit=2"),
        )
        if status != 200 or not isinstance(rows, list) or len(rows) != 1:
            raise PublicationBlocked("the live article to revise was not found")
        self.previous = rows[0]
        unchanged = "&updated_at=eq." + urllib.parse.quote(str(rows[0]["updated_at"]), safe="")
        try:
            replaced = self._replace(slug, article, unchanged)
        except Exception as error:
            # The write may have landed even though the reply was lost.
            self.draft(slug)
            raise PublicationBlocked("CMS revision failed; the previous text was restored") from error
        if not replaced:
            raise PublicationBlocked("the live article changed meanwhile; nothing was revised")

    def draft(self, slug: str) -> None:
        if not self._replace(slug, self.previous):
            raise PublicationBlocked("CMS revision rollback failed")


def exporter_command(repo: Path, input_path: Path) -> list[str]:
    return ["node", str(repo / "scripts" / "export_static_reports.mjs"), "--input", str(input_path)]


def export_from_cms(repo: Path, cms: SupabaseCMS) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8", delete=False) as stream:
        json.dump(cms.published_reports(), stream, ensure_ascii=False)
        input_path = Path(stream.name)
    try:
        completed = subprocess.run(
            exporter_command(repo, input_path), cwd=repo, capture_output=True, text=True,
            timeout=PUBLISH_STEP_TIMEOUTS["export"], check=False,
        )
    finally:
        input_path.unlink(missing_ok=True)
    if completed.returncode != 0:
        raise PublicationBlocked("static exporter failed")
    render_linked_pages(repo)


def render_linked_pages(repo: Path) -> None:
    """Complex pages link the articles named after them, so they follow every article change."""
    completed = subprocess.run(
        [sys.executable, str(repo / "scripts" / "songpa_apt_prices.py"), "render"],
        cwd=repo, capture_output=True, text=True, timeout=PUBLISH_STEP_TIMEOUTS["export"], check=False,
    )
    if completed.returncode != 0:
        raise PublicationBlocked("complex page renderer failed")


def file_hashes(root: Path) -> dict[str, str]:
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in root.rglob("*") if path.is_file()
    }


def changed_hash_paths(root: Path, before: dict[str, str]) -> list[str]:
    after = file_hashes(root)
    return sorted(path for path in before.keys() | after.keys() if before.get(path) != after.get(path))


def _status_paths(repo: Path) -> set[str]:
    result = _run_git(repo, "status", "--porcelain", "-uall")
    if result.returncode != 0:
        raise PublicationBlocked("cannot inspect repository status")
    paths: set[str] = set()
    for line in result.stdout.splitlines():
        if len(line) < 4:
            continue
        path = line[3:].split(" -> ")[-1].replace("\\", "/")
        paths.add(path)
    return paths


def _restore_paths(repo: Path, start: str, paths: Iterable[str]) -> None:
    for path in sorted(set(paths)):
        tracked = _run_git(repo, "ls-files", "--error-unmatch", "--", path).returncode == 0
        if tracked:
            result = _run_git(repo, "restore", f"--source={start}", "--staged", "--worktree", "--", path)
            if result.returncode != 0:
                raise PublicationBlocked(f"could not restore publication path: {path}")
            continue
        target = repo / path
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink(missing_ok=True)


def _sync_main(repo: Path) -> None:
    if _run_git(repo, "fetch", "origin", "main").returncode != 0:
        raise PublicationBlocked("cannot fetch origin/main")
    if _run_git(repo, "merge", "--ff-only", "origin/main").returncode != 0:
        raise PublicationBlocked("main cannot be fast-forwarded")


def _remote_commit_state(repo: Path, commit: str) -> RemoteCommitState:
    if _run_git(repo, "fetch", "origin", "main").returncode != 0:
        return RemoteCommitState.UNKNOWN
    result = _run_git(repo, "merge-base", "--is-ancestor", commit, "origin/main")
    if result.returncode == 0:
        return RemoteCommitState.PRESENT
    if result.returncode == 1:
        return RemoteCommitState.ABSENT
    return RemoteCommitState.UNKNOWN


def _default_push(repo: Path) -> bool:
    return _run_git(repo, "push", "origin", "HEAD:main").returncode == 0


@contextlib.contextmanager
def _publication_lock(repo: Path):
    common = _run_git(repo, "rev-parse", "--git-common-dir")
    if common.returncode != 0 or not common.stdout.strip():
        raise PublicationBlocked("cannot resolve shared git directory")
    common_path = Path(common.stdout.strip())
    if not common_path.is_absolute():
        common_path = repo / common_path
    lock_path = common_path.resolve() / "daily-article-publisher.lock"
    with lock_path.open("a+", encoding="utf-8") as stream:
        try:
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise PublicationBlocked("daily publisher is already running") from error
        yield


def _require_no_unpushed(repo: Path) -> None:
    result = _run_git(repo, "rev-list", "--count", "origin/main..HEAD")
    if result.returncode != 0:
        raise PublicationBlocked("cannot inspect pre-existing unpushed commits")
    if result.stdout.strip() != "0":
        raise PublicationBlocked("publisher refuses pre-existing unpushed commits")


def _require_unchanged_head(repo: Path, expected: str) -> None:
    result = _run_git(repo, "rev-parse", "HEAD")
    if result.returncode != 0 or result.stdout.strip() != expected:
        raise PublicationBlocked("repository HEAD changed during publication")
    _require_no_unpushed(repo)


def public_report_path(slug: str) -> str:
    return f"public/reports/{slug}.html"


def public_report_url(slug: str) -> str:
    return f"https://lottes.co.kr/reports/{urllib.parse.quote(slug, safe='')}.html"


def _append_log(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(value, ensure_ascii=False, sort_keys=True) + "\n")


def _head_revision(repo: Path) -> str:
    result = _run_git(repo, "rev-parse", "HEAD")
    if result.returncode != 0 or not re.fullmatch(r"[0-9a-f]{40,64}", result.stdout.strip()):
        raise PublicationBlocked("cannot resolve exact code revision")
    return result.stdout.strip()


def _require_revision_files_clean(repo: Path) -> None:
    result = _run_git(
        repo, "status", "--porcelain", "--untracked-files=all", "--",
        ".",
    )
    if result.returncode != 0 or result.stdout.strip():
        raise PublicationBlocked("workflow code or tests differ from the recorded code revision")


def prepare_article(
    article: dict,
    *,
    repo: Path,
    reviewer: Callable[[dict], dict] = request_legal_review,
    test_runner: Callable[[], bool] | None = None,
    existing_articles: Iterable[dict] | None = None,
    url_checker: Callable[[str], bool] = _default_url_checker,
    today: str | None = None,
) -> dict:
    """Verify, review and test an article, returning a revision-bound receipt."""
    repo = repo.resolve()
    _require_revision_files_clean(repo)
    revision = _head_revision(repo)
    today = today or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    existing = load_existing_articles() if existing_articles is None else list(existing_articles)
    errors = validate_article(article, existing_articles=existing, url_checker=url_checker, today=today)
    if errors:
        raise PublicationBlocked("; ".join(dict.fromkeys(errors)))
    final, verdicts = review_article(article, reviewer=reviewer)
    errors = validate_article(final, existing_articles=existing, url_checker=url_checker, today=today)
    if errors:
        raise PublicationBlocked("post-review validation failed: " + "; ".join(dict.fromkeys(errors)))
    runner = test_runner or (lambda: run_all_verification(repo))
    if not runner():
        raise PublicationBlocked("prepare verification tests failed")
    _require_revision_files_clean(repo)
    if _head_revision(repo) != revision:
        raise PublicationBlocked("code revision changed during prepare")
    digest = canonical_sha256(final)
    return {
        "version": 2,
        "code_revision": revision,
        "article_sha256": digest,
        "article": final,
        "legal_verdicts": verdicts,
        "verification": {"all_tests": True},
    }


def validate_prepared_receipt(
    receipt: dict,
    *,
    repo: Path,
    existing_articles: Iterable[dict] | None = None,
    url_checker: Callable[[str], bool] = _default_url_checker,
    today: str | None = None,
) -> dict:
    """Fail closed unless the receipt matches both current code and content."""
    required = {
        "version", "code_revision", "article_sha256", "article", "legal_verdicts", "verification",
    }
    if not isinstance(receipt, dict) or set(receipt) != required or receipt.get("version") != 2:
        raise PublicationBlocked("prepared receipt schema is invalid")
    article = receipt.get("article")
    verdicts = receipt.get("legal_verdicts")
    if not isinstance(article, dict) or canonical_sha256(article) != receipt.get("article_sha256"):
        raise PublicationBlocked("prepared article content hash does not match")
    if (not isinstance(verdicts, list) or not verdicts or len(verdicts) > 2
            or any(value not in {"OK", "EDIT", "RED FLAG"} for value in verdicts)
            or verdicts[-1] not in {"OK", "EDIT"}
            or receipt.get("verification") != {"all_tests": True}):
        raise PublicationBlocked("prepared review or verification result is invalid")
    _require_revision_files_clean(repo.resolve())
    if _head_revision(repo.resolve()) != receipt.get("code_revision"):
        raise PublicationBlocked("prepared receipt is for a different code revision")
    today = today or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    existing = load_existing_articles() if existing_articles is None else list(existing_articles)
    errors = validate_article(article, existing_articles=existing, url_checker=url_checker, today=today)
    if errors:
        raise PublicationBlocked("prepared article preflight failed: " + "; ".join(dict.fromkeys(errors)))
    return json.loads(json.dumps(article, ensure_ascii=False))


def publish_article(
    article: dict,
    *,
    repo: Path,
    cms,
    exporter: Callable[[dict], None],
    test_runner: Callable[[], bool],
    guard_runner: Callable[[], bool],
    site_checker: Callable[[str], PublicURLState],
    reviewer: Callable[[dict], dict] = request_legal_review,
    push_runner: Callable[[], bool] | None = None,
    remote_commit_checker: Callable[[str], RemoteCommitState] | None = None,
    sync_runner: Callable[[], None] | None = None,
    url_checker: Callable[[str], bool] = _default_url_checker,
    today: str | None = None,
    expected_revision: str | None = None,
    prepared_verdicts: list[str] | None = None,
    allowed_paths: tuple[str, ...] = ALLOWED_EXPORT_PATHS,
    log_path: Path = Path("/opt/data/logs/daily-article-publisher.jsonl"),
) -> dict:
    """Run the owner-authorized production path; dependencies remain replaceable in tests."""
    repo = repo.resolve()
    today = today or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    slug = str(article.get("slug") or "")
    state_before = PublicURLState.PRESENT if is_revision(article, today) else PublicURLState.ABSENT
    push = push_runner or (lambda: _default_push(repo))
    remote_state = remote_commit_checker or (lambda commit: _remote_commit_state(repo, commit))
    sync = sync_runner or (lambda: _sync_main(repo))
    with _publication_lock(repo):
        branch = _run_git(repo, "branch", "--show-current")
        if branch.returncode != 0 or branch.stdout.strip() != "main":
            raise PublicationBlocked("publisher requires the main branch")
        sync()
        if expected_revision is not None and _head_revision(repo) != expected_revision:
            raise PublicationBlocked("prepared receipt is for a different code revision")
        initial_paths = _status_paths(repo)
        if any(path_allowed(path, allowed_paths) for path in initial_paths):
            raise PublicationBlocked("publication-owned files already have local changes")
        _require_no_unpushed(repo)

        existing = cms.existing_articles(today)
        errors = validate_article(article, existing_articles=existing, url_checker=url_checker, today=today)
        if errors:
            raise PublicationBlocked("; ".join(dict.fromkeys(errors)))
        if prepared_verdicts is None:
            final, verdicts = review_article(article, reviewer=reviewer)
        else:
            final = json.loads(json.dumps(article, ensure_ascii=False))
            verdicts = list(prepared_verdicts)
        errors = validate_article(final, existing_articles=existing, url_checker=url_checker, today=today)
        if errors:
            raise PublicationBlocked("post-review validation failed: " + "; ".join(dict.fromkeys(errors)))

        sync()
        if expected_revision is not None and _head_revision(repo) != expected_revision:
            raise PublicationBlocked("prepared receipt is for a different code revision")
        _require_no_unpushed(repo)
        start = _run_git(repo, "rev-parse", "HEAD").stdout.strip()
        if not start:
            raise PublicationBlocked("cannot resolve publication base commit")
        owned_changes: set[str] = set()
        cms_published = False
        pushed = False
        push_started = False
        commit = ""
        draft_error: Exception | None = None

        def draft_cms() -> None:
            nonlocal draft_error
            try:
                cms.draft(slug)
            except Exception as rollback_error:  # rollback continues so site and CMS are both attempted
                draft_error = rollback_error

        try:
            # Re-check the CMS immediately before its first write.
            latest = cms.existing_articles(today)
            errors = validate_article(final, existing_articles=latest, url_checker=url_checker, today=today)
            if errors:
                raise PublicationBlocked("CMS pre-publish check failed: " + "; ".join(dict.fromkeys(errors)))
            _require_unchanged_head(repo, start)
            cms.publish(final)
            cms_published = True
            exporter(final)
            after = _status_paths(repo)
            owned_changes = after - initial_paths
            if not owned_changes or any(not path_allowed(path, allowed_paths) for path in owned_changes):
                raise PublicationBlocked("export changed missing or unrelated files")
            expected_report_path = public_report_path(slug)
            if expected_report_path not in owned_changes:
                raise PublicationBlocked("export did not change the expected report path")
            if not test_runner():
                raise PublicationBlocked("verification tests failed")
            _require_unchanged_head(repo, start)
            add = _run_git(repo, "add", "--", *sorted(owned_changes))
            if add.returncode != 0:
                raise PublicationBlocked("could not stage exported files")
            created = _run_git(
                repo, "commit", "--only", "-m", f"{COMMIT_PREFIX} ({slug})", "--", *sorted(owned_changes),
            )
            if created.returncode != 0:
                raise PublicationBlocked("publication commit failed")
            commit = _run_git(repo, "rev-parse", "HEAD").stdout.strip()
            names = set(_run_git(repo, "diff", "--name-only", f"{start}..{commit}").stdout.splitlines())
            if names != owned_changes:
                raise PublicationBlocked("publication commit contains an unexpected file")
            push_started = True
            pushed = push()
            if not pushed:
                observed_remote = remote_state(commit)
                if observed_remote is RemoteCommitState.PRESENT:
                    pushed = True
                elif observed_remote is RemoteCommitState.UNKNOWN:
                    result = {
                        "published": 0,
                        "reason": "publication push outcome could not be confirmed; CMS was left published",
                        "article_sha256": canonical_sha256(final),
                    }
                    _append_log(log_path, {**result, "slug": slug, "legal_verdicts": verdicts})
                    return result
            if not pushed:
                raise PublicationBlocked("publication push failed")
            if not guard_runner():
                raise PublicationBlocked("post-push guard failed")
            if site_checker(public_report_url(slug)) is not PublicURLState.PRESENT:
                raise PublicationBlocked("published URL did not return 200")
            result = {"published": 1, "reason": "ok", "article_sha256": canonical_sha256(final)}
            _append_log(log_path, {**result, "slug": slug, "legal_verdicts": verdicts})
            return result
        except BaseException as error:
            # If the transport was interrupted, reconcile the remote before
            # assuming that the commit was never accepted.
            if push_started and commit and not pushed:
                observed_remote = remote_state(commit)
                if observed_remote is RemoteCommitState.UNKNOWN:
                    result = {"published": 0, "reason": "push outcome unknown; manual reconciliation required",
                              "article_sha256": canonical_sha256(final)}
                    _append_log(log_path, {**result, "slug": slug, "legal_verdicts": verdicts})
                    return result
                pushed = observed_remote is RemoteCommitState.PRESENT
            interrupted = isinstance(error, (KeyboardInterrupt, SystemExit))
            # The exporter can fail after writing. Discover its paths before
            # restoring only publication-owned files.
            try:
                owned_changes.update(_status_paths(repo) - initial_paths)
            except PublicationBlocked:
                pass
            if cms_published:
                draft_cms()
            current = _run_git(repo, "rev-parse", "HEAD").stdout.strip()
            if pushed and commit:
                rollback_ok = True
                if current == commit:
                    rollback_ok = _run_git(repo, "revert", "--no-edit", commit).returncode == 0
                rollback_ok = rollback_ok and push()
                state = site_checker(public_report_url(slug)) if rollback_ok else PublicURLState.UNKNOWN
                if not rollback_ok or state is not state_before:
                    error = PublicationBlocked(f"{error}; site rollback could not be confirmed")
                else:
                    error = PublicationBlocked(f"{error}; site rollback confirmed")
            else:
                if commit and current == commit:
                    _run_git(repo, "update-ref", "refs/heads/main", start, commit)
                    _restore_paths(repo, start, (
                        path for path in owned_changes if path_allowed(path, allowed_paths)
                    ))
                elif current == start:
                    _restore_paths(repo, start, (
                        path for path in owned_changes if path_allowed(path, allowed_paths)
                    ))
                else:
                    error = PublicationBlocked(
                        f"{error}; repository HEAD changed, so publication files were left for manual recovery"
                    )
            if draft_error:
                error = PublicationBlocked(f"{error}; CMS draft rollback failed")
            result = {"published": 0, "reason": str(error), "article_sha256": canonical_sha256(final)}
            _append_log(log_path, {**result, "slug": slug, "legal_verdicts": verdicts})
            if interrupted:
                raise
            return result


def publish_prepared(receipt: dict, **kwargs) -> dict:
    """Publish only a receipt produced for the currently checked-out revision."""
    repo = Path(kwargs["repo"]).resolve()
    today = kwargs.get("today") or datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
    article = validate_prepared_receipt(
        receipt,
        repo=repo,
        existing_articles=kwargs["cms"].existing_articles(today),
        url_checker=kwargs.get("url_checker", _default_url_checker),
        today=today,
    )
    return publish_article(
        article,
        expected_revision=receipt["code_revision"],
        prepared_verdicts=receipt["legal_verdicts"],
        **kwargs,
    )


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


def _run_guard(repo: Path) -> bool:
    env = os.environ.copy()
    env["LOTTEREAL_PUBLIC_CONTENT_ONLY"] = "1"
    result = subprocess.run(
        [sys.executable, "scripts/post_push_guard.py", "--no-rollback"],
        cwd=repo, capture_output=True, text=True,
        timeout=PUBLISH_STEP_TIMEOUTS["post_push_guard"], check=False, env=env,
    )
    if result.returncode != 0:
        print(result.stdout[-1500:], file=sys.stderr)
    return result.returncode == 0


def _site_status(url: str) -> PublicURLState:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "LotteReal-Daily-Publisher/1.0"}, method="HEAD",
    )
    try:
        with urllib.request.urlopen(request, timeout=PUBLISH_STEP_TIMEOUTS["public_url"]) as response:
            return PublicURLState.PRESENT if response.status == 200 else PublicURLState.UNKNOWN
    except urllib.error.HTTPError as error:
        return PublicURLState.ABSENT if error.code in (404, 410) else PublicURLState.UNKNOWN
    except (OSError, urllib.error.URLError, ValueError):
        return PublicURLState.UNKNOWN


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="daily article validation and owner-authorized publication")
    commands = parser.add_subparsers(dest="command", required=True)
    automatic_prepare = commands.add_parser("prepare", help="verify, legally review and test one article")
    automatic_prepare.add_argument("article", type=Path)
    automatic_prepare.add_argument("receipt_file", type=Path)
    automatic_prepare.add_argument("--repo", type=Path, default=REPO)
    prepare = commands.add_parser("prepare-only", help="copy one draft article to an external queue file")
    prepare.add_argument("article", type=Path)
    prepare.add_argument("queue_file", type=Path)
    review = commands.add_parser("legal-review", help="review one external queue file with the isolated legalbot profile")
    review.add_argument("queue_file", type=Path)
    review.add_argument("--timeout", type=int, default=600)
    validate = commands.add_parser("validate", help="validate a reviewed receipt without publishing")
    validate.add_argument("queue_file", type=Path)
    publish = commands.add_parser("publish", help="publish one exact prepared receipt")
    publish.add_argument("article", type=Path)
    publish.add_argument("--repo", type=Path, default=REPO)
    publish.add_argument("--log", type=Path, default=Path("/opt/data/logs/daily-article-publisher.jsonl"))
    publish.add_argument("--confirm-production-publish", action="store_true")
    args = parser.parse_args(argv)

    if args.command == "publish":
        if not args.article.exists():
            return 0
        if not args.confirm_production_publish:
            raise PublicationBlocked("publish requires --confirm-production-publish")
        value = json.loads(args.article.read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            raise PublicationBlocked("receipt must be a JSON object")
        today = datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()
        cms = (RevisionCMS if is_revision(value.get("article") or {}, today) else SupabaseCMS)(load_env())
        recovery_budget = PUBLISH_STEP_TIMEOUTS["rollback"]
        with _phase_limit(sum(PUBLISH_STEP_TIMEOUTS.values()) - recovery_budget, recovery_budget):
            result = publish_prepared(
                value,
                repo=args.repo,
                cms=cms,
                exporter=lambda _article: export_from_cms(args.repo, cms),
                test_runner=lambda: True,
                guard_runner=lambda: _run_guard(args.repo),
                site_checker=_site_status,
                log_path=args.log,
            )
        return 0 if result["published"] else 1

    if args.command == "prepare":
        if not _outside_repo(args.receipt_file):
            raise PublicationBlocked("receipt file must be outside the repository")
        value = json.loads(args.article.read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            raise PublicationBlocked("article must be a JSON object")
        with _phase_limit(sum(PREPARE_STEP_TIMEOUTS.values())):
            receipt_value = prepare_article(
                value, repo=args.repo, existing_articles=SupabaseCMS(load_env()).existing_articles(""),
            )
        _atomic_json(args.receipt_file, receipt_value)
        print(json.dumps({
            "ok": True,
            "mode": "prepared",
            "code_revision": receipt_value["code_revision"],
            "article_sha256": receipt_value["article_sha256"],
        }))
        return 0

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
