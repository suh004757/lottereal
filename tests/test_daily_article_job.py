import datetime
import hashlib
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from scripts import daily_article_job as job


class FixtureClock(datetime.datetime):
    """The fixtures are dated 2026-12-22, so "today" must not follow the real calendar."""

    @classmethod
    def now(cls, tz=None):
        return cls(2026, 12, 22, 12, 0, tzinfo=tz)


def setUpModule():
    clock = mock.patch.object(job, "datetime", SimpleNamespace(datetime=FixtureClock))
    clock.start()
    unittest.addModuleCleanup(clock.stop)


SECTIONS = (
    "## 먼저 볼 내용",
    "## 확인된 흐름",
    "## 상담 전에 확인할 점",
    "## 자료와 한계",
)


def sha(value):
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()


def article(body_suffix="", slug="2026-12-22-jamsil-check", title="2026년 12월 22일 잠실 계약 확인"):
    body = "\n\n".join((
        f"{SECTIONS[0]}\n결론부터 확인합니다. {body_suffix}",
        f"{SECTIONS[1]}\n가격보다 권리 확인을 먼저 합니다.",
        f"{SECTIONS[2]}\n공식 원문과 계약 당일 서류를 대조합니다.",
        f"{SECTIONS[3]}\n2026년 12월 22일 기준이며 내용은 바뀔 수 있습니다. 정보 제공 목적입니다.",
    ))
    return {
        "slug": slug,
        "title": title,
        "summary": "잠실에서 계약 전에 바로 확인할 순서를 정리한 실제 행동 안내입니다.",
        "report_md": body,
        "evidence_json": [
            {"name": "국토교통부", "url": "https://www.molit.go.kr/", "checkedAt": "2026-12-22"},
            {"name": "정부24", "url": "https://www.gov.kr/", "checkedAt": "2026-12-22"},
        ],
        "status": "draft",
        "metadata": {
            "content_type": "local_guide",
            "content_topics": ["계약", "잠실"],
            "neighborhood": "jamsil",
            "as_of": "2026-12-22",
            "published_at": "2026-12-22",
        },
    }


def receipt(verdict="OK", edits=None, value=None):
    value = value or article()
    reviewed = sha(value)
    edits = edits or []
    final = json.loads(json.dumps(value, ensure_ascii=False))
    for edit in edits:
        final[edit["field"]] = final[edit["field"]].replace(edit["original"], edit["replacement"], 1)
    return {
        "version": 1,
        "article": value,
        "legal_review": {
            "reviewer": "legalbot",
            "verdict": verdict,
            "reviewed_article_sha256": reviewed,
            "edits": edits,
            "red_flags": [],
            "final_article_sha256": sha(final),
        },
    }


class FakeCMS:
    def __init__(self):
        self.state = "missing"
        self.article = None
        self.draft_calls = 0

    def publish(self, value):
        self.article = value
        self.state = "published"

    def existing_articles(self, _day):
        return []

    def draft(self, _slug):
        self.draft_calls += 1
        self.state = "draft"


class DailyArticleValidationTests(unittest.TestCase):
    def test_ok_and_edit_receipts_validate_and_hash_exact_final_article(self):
        ok = job.validate_receipt(receipt(), existing_articles=[], url_checker=lambda _url: True)
        self.assertEqual(ok["report_md"], article()["report_md"])

        edit = {"field": "report_md", "original": "가격보다", "replacement": "계약금 지급보다"}
        edited = job.validate_receipt(receipt("EDIT", [edit]), existing_articles=[], url_checker=lambda _url: True)
        self.assertIn("계약금 지급보다", edited["report_md"])

    def test_fail_closed_for_review_and_content_errors(self):
        cases = []
        for verdict in ("RED FLAG", "TIMEOUT", "maybe"):
            cases.append(receipt(verdict))
        changed = receipt()
        changed["article"]["summary"] += " 변경"
        cases.append(changed)
        missing_source = receipt(value={**article(), "evidence_json": article()["evidence_json"][:1]})
        cases.append(missing_source)
        bad_edit = receipt("EDIT", [{"field": "report_md", "original": "없는 원문", "replacement": "수정"}])
        cases.append(bad_edit)
        duplicate = receipt()

        for candidate in cases:
            with self.subTest(candidate=candidate["legal_review"]["verdict"]):
                with self.assertRaises(job.PublicationBlocked):
                    job.validate_receipt(candidate, existing_articles=[], url_checker=lambda _url: True)
        with self.assertRaises(job.PublicationBlocked):
            job.validate_receipt(duplicate, existing_articles=[article()], url_checker=lambda _url: True)

    def test_html_secrets_pii_and_unreachable_sources_are_blocked(self):
        unsafe = article("<script>alert(1)</script> test@example.com ghp_abcdefghijklmnopqrstuvwxyz123456")
        with self.assertRaises(job.PublicationBlocked):
            job.validate_receipt(receipt(value=unsafe), existing_articles=[], url_checker=lambda _url: False)

    def test_a_second_article_is_allowed_on_one_day_but_not_a_third(self):
        def published(name):
            return article(slug=f"2026-12-22-{name}", title=f"다른 글 {name}")
        for count, blocked in ((1, False), (2, True)):
            errors = job.validate_article(article(), existing_articles=(published(str(i)) for i in range(count)), url_checker=lambda _: True)
            self.assertEqual("daily publication limit already reached" in errors, blocked, errors)

    def test_nonapproved_source_is_not_contacted(self):
        value = article()
        value["evidence_json"][1]["url"] = "https://example.invalid/reference"
        urls_seen = []
        errors = job.validate_article(value, existing_articles=[], url_checker=lambda url: not urls_seen.append(url))
        self.assertIn("evidence URL host or syntax is not allowed", errors)
        self.assertEqual(urls_seen, ["https://www.molit.go.kr/"])

    def test_private_metadata_is_not_forwarded_to_legal_profile(self):
        value = article()
        value["metadata"]["notes"] = "fixture@example.invalid"
        with mock.patch.object(job.subprocess, "run") as run:
            with self.assertRaisesRegex(job.PublicationBlocked, "pre-review"):
                job.request_legal_review(value)
        run.assert_not_called()

    def test_legal_response_parser_accepts_only_strict_json_contract(self):
        reviewed = article()
        raw = json.dumps({
            "verdict": "EDIT",
            "reviewed_article_sha256": sha(reviewed),
            "edits": [{"field": "report_md", "original": "가격보다", "replacement": "계약금 지급보다"}],
            "red_flags": [],
        }, ensure_ascii=False)
        parsed = job.parse_legal_response(raw, reviewed)
        self.assertEqual(parsed["reviewer"], "legalbot")
        with self.assertRaises(job.PublicationBlocked):
            job.parse_legal_response("판정: OK", reviewed)

    def test_legal_review_timeout_fails_closed_and_prompt_pins_required_headings(self):
        prompt = job.legal_prompt(article())
        for section in SECTIONS:
            self.assertIn(section, prompt)
        with mock.patch.object(job.shutil, "which", return_value="/bin/hermes"), \
             mock.patch.object(job.subprocess, "run", side_effect=subprocess.TimeoutExpired("hermes", 1)):
            with self.assertRaises(job.PublicationBlocked):
                job.request_legal_review(article(), timeout=1)


class OfflinePublicationTransactionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = None
        self.addCleanup(self._cleanup_repo)
        self.reset_repo()

    def _cleanup_repo(self):
        if self.tmp is not None:
            self.tmp.cleanup()
            self.tmp = None

    def reset_repo(self):
        self._cleanup_repo()
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self.tmp.name) / "repo"
        self.remote = Path(self.tmp.name) / "remote.git"
        self.repo.mkdir()
        subprocess.run(["git", "init", "--bare", str(self.remote)], check=True, capture_output=True)
        subprocess.run(["git", "init", "-b", "main"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "test@example.invalid"], cwd=self.repo, check=True)
        subprocess.run(["git", "config", "user.name", "Offline Test"], cwd=self.repo, check=True)
        (self.repo / "seed.txt").write_text("seed\n", encoding="utf-8")
        subprocess.run(["git", "add", "seed.txt"], cwd=self.repo, check=True)
        subprocess.run(["git", "commit", "-m", "seed"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "remote", "add", "origin", str(self.remote)], cwd=self.repo, check=True)
        subprocess.run(["git", "push", "-u", "origin", "main"], cwd=self.repo, check=True, capture_output=True)
        self.cms = FakeCMS()
        self.validated = job.validate_receipt(receipt(), existing_articles=[], url_checker=lambda _url: True)

    def run_case(self, fail_at=None):
        def export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)

        return job.publish_article(
            self.validated,
            repo=self.repo,
            cms=self.cms,
            exporter=export,
            test_runner=lambda: fail_at != "tests",
            push_runner=(lambda: False) if fail_at == "push" else None,
            guard_runner=lambda: fail_at != "guard",
            site_checker=lambda _url: (
                job.PublicURLState.ABSENT if fail_at == "guard" else job.PublicURLState.PRESENT
            ),
            reviewer=reviewer,
            url_checker=lambda _url: True,
            today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )

    def test_prepared_receipt_runs_normal_publish_without_a_second_review(self):
        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)

        prepared = job.prepare_article(
            article(), repo=self.repo, reviewer=reviewer, test_runner=lambda: True,
            existing_articles=[], url_checker=lambda _url: True, today="2026-12-22",
        )

        def export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(value["title"], encoding="utf-8")

        result = job.publish_prepared(
            prepared, repo=self.repo, cms=self.cms, exporter=export,
            test_runner=lambda: True, guard_runner=lambda: True,
            site_checker=lambda _url: job.PublicURLState.PRESENT,
            reviewer=lambda _value: self.fail("publish must not run legal review again"),
            url_checker=lambda _url: True, today="2026-12-22",
            log_path=self.repo.parent / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 1)
        self.assertEqual(self.cms.state, "published")

    def test_ok_and_edit_publish_once_in_temporary_git_and_mock_cms(self):
        result = self.run_case()
        self.assertEqual(result["published"], 1)
        self.assertEqual(self.cms.state, "published")
        remote_log = subprocess.run(
            ["git", "--git-dir", str(self.remote), "log", "--format=%s", "main", "-1"],
            check=True, text=True, capture_output=True,
        ).stdout
        self.assertIn("[verified] Publish daily article", remote_log)

        self.reset_repo()
        edit = {"field": "report_md", "original": "가격보다", "replacement": "계약금 지급보다"}
        self.validated = job.validate_receipt(
            receipt("EDIT", [edit]), existing_articles=[], url_checker=lambda _url: True,
        )
        edited = self.run_case()
        self.assertEqual(edited["published"], 1)
        self.assertIn("계약금 지급보다", self.cms.article["report_md"])

    def test_failures_publish_zero_or_restore_cms_to_draft(self):
        for fail_at in ("tests", "push", "guard"):
            with self.subTest(fail_at=fail_at):
                self.reset_repo()
                result = self.run_case(fail_at)
                self.assertEqual(result["published"], 0)
                self.assertEqual(self.cms.state, "draft")

    def test_failed_push_that_reached_remote_is_accepted(self):
        def push_then_report_failure():
            subprocess.run(
                ["git", "push", "origin", "HEAD:main"], cwd=self.repo, check=True, capture_output=True,
            )
            return False

        def run_with_false_result():
            def export(value):
                target = self.repo / "public" / "reports" / f"{value['slug']}.html"
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(value["title"], encoding="utf-8")

            def reviewer(value):
                return job.parse_legal_response(json.dumps({
                    "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
                }), value)

            return job.publish_article(
                self.validated, repo=self.repo, cms=self.cms, exporter=export,
                test_runner=lambda: True, push_runner=push_then_report_failure,
                guard_runner=lambda: True, site_checker=lambda _url: job.PublicURLState.PRESENT,
                reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
                log_path=Path(self.tmp.name) / "publisher.jsonl",
            )

        self.assertEqual(run_with_false_result()["published"], 1)

    def test_failure_preserves_unrelated_work(self):
        unrelated = self.repo / "other-work.txt"
        unrelated.write_text("keep", encoding="utf-8")
        self.assertEqual(self.run_case("push")["published"], 0)
        self.assertEqual(unrelated.read_text(encoding="utf-8"), "keep")

    def test_exporter_exception_restores_paths_it_modified(self):
        def failing_export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("partial", encoding="utf-8")
            raise RuntimeError("export failed after write")

        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)

        result = job.publish_article(
            self.validated, repo=self.repo, cms=self.cms, exporter=failing_export,
            test_runner=lambda: True, guard_runner=lambda: True,
            site_checker=lambda _url: job.PublicURLState.PRESENT,
            reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 0)
        self.assertFalse((self.repo / "public" / "reports" / f"{self.validated['slug']}.html").exists())

    def test_keyboard_interrupt_rolls_back_cms_and_export_before_propagating(self):
        def interrupted_export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("partial", encoding="utf-8")
            raise KeyboardInterrupt()

        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)

        with self.assertRaises(KeyboardInterrupt):
            job.publish_article(
                self.validated, repo=self.repo, cms=self.cms, exporter=interrupted_export,
                test_runner=lambda: True, guard_runner=lambda: True,
                site_checker=lambda _url: job.PublicURLState.PRESENT,
                reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
                log_path=self.repo.parent / "publisher.jsonl",
            )
        self.assertEqual(self.cms.state, "draft")
        self.assertFalse((self.repo / "public" / "reports" / f"{self.validated['slug']}.html").exists())

    def test_guard_rollback_drafts_once_and_unknown_url_is_not_reported_absent(self):
        checks = []

        def unknown(url):
            checks.append(url)
            return job.PublicURLState.UNKNOWN

        def export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(value["title"], encoding="utf-8")
        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)
        result = job.publish_article(
            self.validated, repo=self.repo, cms=self.cms, exporter=export,
            test_runner=lambda: True, guard_runner=lambda: False, site_checker=unknown,
            reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 0)
        self.assertIn("could not be confirmed", result["reason"])
        self.assertNotIn("rollback confirmed", result["reason"])
        self.assertEqual(self.cms.draft_calls, 1)
        self.assertEqual(checks, [job.public_report_url(self.validated["slug"])])

    def test_push_unknown_does_not_draft_cms_or_claim_remote_absence(self):
        def export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(value["title"], encoding="utf-8")
        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)
        result = job.publish_article(
            self.validated, repo=self.repo, cms=self.cms, exporter=export,
            test_runner=lambda: True, push_runner=lambda: False,
            remote_commit_checker=lambda _commit: job.RemoteCommitState.UNKNOWN,
            guard_runner=lambda: True, site_checker=lambda _url: job.PublicURLState.PRESENT,
            reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 0)
        self.assertIn("outcome could not be confirmed", result["reason"])
        self.assertEqual(self.cms.state, "published")
        self.assertEqual(self.cms.draft_calls, 0)

    def test_expected_report_file_must_be_exported_and_checked_by_exact_url(self):
        checked = []
        def export(_value):
            target = self.repo / "public" / "index.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("changed", encoding="utf-8")
        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)
        result = job.publish_article(
            self.validated, repo=self.repo, cms=self.cms, exporter=export,
            test_runner=lambda: True, guard_runner=lambda: True,
            site_checker=lambda url: checked.append(url) or job.PublicURLState.PRESENT,
            reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 0)
        self.assertIn("expected report path", result["reason"])
        self.assertEqual(checked, [])

    def test_second_sync_unpushed_commit_blocks_before_cms_write(self):
        calls = 0
        def sync():
            nonlocal calls
            calls += 1
            if calls == 2:
                (self.repo / "raced.txt").write_text("race", encoding="utf-8")
                subprocess.run(["git", "add", "raced.txt"], cwd=self.repo, check=True)
                subprocess.run(["git", "commit", "-m", "raced"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaisesRegex(job.PublicationBlocked, "pre-existing unpushed"):
            job.publish_article(
                self.validated, repo=self.repo, cms=self.cms, exporter=lambda _value: None,
                test_runner=lambda: True, guard_runner=lambda: True,
                site_checker=lambda _url: job.PublicURLState.PRESENT,
                reviewer=lambda value: job.parse_legal_response(json.dumps({
                    "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
                }), value),
                sync_runner=sync, url_checker=lambda _url: True, today="2026-12-22",
                log_path=Path(self.tmp.name) / "publisher.jsonl",
            )
        self.assertEqual(self.cms.state, "missing")

    def test_concurrent_commit_after_export_is_not_rewritten_or_reset(self):
        def export(value):
            target = self.repo / "public" / "reports" / f"{value['slug']}.html"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(value["title"], encoding="utf-8")

        def concurrent_test_runner():
            (self.repo / "other-work.txt").write_text("committed elsewhere", encoding="utf-8")
            subprocess.run(["git", "add", "other-work.txt"], cwd=self.repo, check=True)
            subprocess.run(["git", "commit", "-m", "other worker"], cwd=self.repo, check=True, capture_output=True)
            return True

        def reviewer(value):
            return job.parse_legal_response(json.dumps({
                "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
            }), value)

        result = job.publish_article(
            self.validated, repo=self.repo, cms=self.cms, exporter=export,
            test_runner=concurrent_test_runner, guard_runner=lambda: True,
            site_checker=lambda _url: job.PublicURLState.PRESENT,
            reviewer=reviewer, url_checker=lambda _url: True, today="2026-12-22",
            log_path=Path(self.tmp.name) / "publisher.jsonl",
        )
        self.assertEqual(result["published"], 0)
        self.assertIn("left for manual recovery", result["reason"])
        self.assertEqual(self.cms.state, "draft")
        self.assertEqual((self.repo / "other-work.txt").read_text(encoding="utf-8"), "committed elsewhere")
        subject = subprocess.run(
            ["git", "log", "-1", "--format=%s"], cwd=self.repo, check=True, text=True, capture_output=True,
        ).stdout.strip()
        self.assertEqual(subject, "other worker")

    def test_rehearsal_refuses_non_main_and_preserves_unrelated_dirty_file(self):
        subprocess.run(["git", "checkout", "-b", "other"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaises(job.PublicationBlocked):
            self.run_case()
        subprocess.run(["git", "checkout", "main"], cwd=self.repo, check=True, capture_output=True)
        (self.repo / "dirty.txt").write_text("dirty", encoding="utf-8")
        self.assertEqual(self.run_case()["published"], 1)
        self.assertEqual((self.repo / "dirty.txt").read_text(encoding="utf-8"), "dirty")

    def test_rehearsal_refuses_preexisting_unpushed_commit(self):
        (self.repo / "ahead.txt").write_text("ahead", encoding="utf-8")
        subprocess.run(["git", "add", "ahead.txt"], cwd=self.repo, check=True)
        subprocess.run(["git", "commit", "-m", "unrelated"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaises(job.PublicationBlocked):
            self.run_case()

    def test_fake_cms_slug_duplicate_blocks_before_write(self):
        self.cms.existing_articles = lambda _day: [article()]
        with self.assertRaisesRegex(job.PublicationBlocked, "already exists"):
            self.run_case()
        self.assertEqual(self.cms.state, "missing")


class EntrypointSafetyTests(unittest.TestCase):
    def test_cli_has_confirmed_production_publish_mode(self):
        source = Path(job.__file__).read_text(encoding="utf-8")
        self.assertIn("prepare-only", source)
        self.assertIn("confirm-production-publish", source)

    def test_publish_without_todays_article_is_quiet_success(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch("builtins.print") as output:
            result = job.main([
                "publish", str(Path(tmp) / "missing.json"), "--confirm-production-publish",
            ])
        self.assertEqual(result, 0)
        output.assert_not_called()

    def test_full_python_runner_executes_every_file_as_separate_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tests = root / "tests"
            tests.mkdir()
            for name in ("test_a.py", "test_b.py", "test_c.py"):
                (tests / name).write_text("", encoding="utf-8")
            completed = subprocess.CompletedProcess([], 0, "", "")
            with mock.patch.object(job.subprocess, "run", return_value=completed) as runner:
                self.assertTrue(job.run_all_python_tests(root))
            modules = sorted(call.args[0][-1] for call in runner.call_args_list)
            self.assertEqual(modules, ["tests.test_a", "tests.test_b", "tests.test_c"])
            self.assertTrue(all(call.kwargs["timeout"] == 300 for call in runner.call_args_list))


class SecondRoundRequirementsTests(unittest.TestCase):
    def test_writing_prompt_pins_local_actionable_quality_bar(self):
        prompt = job.article_writing_prompt("2026-12-22")
        for phrase in (
            "2026-12-15-songpa-restaurant-lease-before-deposit", "송파·잠실", "담당 부서",
            "질문", "무엇을 들고", "[1]", "내부 링크", "시의성", "전국 어디서나 통하는 글은 버리세요",
            "content_type", "2026-12-22",
        ):
            self.assertIn(phrase, prompt)

    def test_validation_calls_cms_validator_and_accepts_disclosure_variants(self):
        for phrase in ("바뀔 수", "달라질 수", "틀릴 수"):
            value = article()
            value["report_md"] = value["report_md"].replace("바뀔 수", phrase)
            with mock.patch.object(job, "validate_report_copy", return_value=[]) as validator:
                self.assertEqual(job.validate_article(
                    value, existing_articles=[], url_checker=lambda _url: True, today="2026-12-22",
                ), [])
            validator.assert_called_once_with(value)

    def test_source_allowlist_includes_named_domains_and_subdomains(self):
        urls = (
            "https://office.songpa.go.kr/a", "https://reb.or.kr/a", "https://x.bok.or.kr/a",
            "https://khug.or.kr/a", "https://fss.or.kr/a", "https://kfb.or.kr/a",
            "https://korea.kr/a", "https://realtyprice.kr/a", "https://kict.re.kr/a",
            "https://lh.or.kr/a", "https://i-sh.co.kr/a", "https://applyhome.co.kr/a",
        )
        for url in urls:
            with self.subTest(url=url):
                self.assertTrue(job._approved_source(url))
        self.assertFalse(job._approved_source("https://reb.or.kr.evil.invalid/a"))

    def test_url_checker_keeps_cookies_and_retries_one_timeout(self):
        response = mock.MagicMock(status=200)
        response.__enter__.return_value = response
        opener = mock.Mock()
        opener.open.side_effect = [TimeoutError(), response]
        with mock.patch.object(job.urllib.request, "build_opener", return_value=opener) as build:
            self.assertTrue(job._default_url_checker("https://www.molit.go.kr/"))
        self.assertEqual(opener.open.call_count, 2)
        self.assertTrue(any(
            isinstance(handler, job.urllib.request.HTTPCookieProcessor)
            for handler in build.call_args.args
        ))

    def test_legal_prompt_and_review_retry_contract(self):
        prompt = job.legal_prompt(article())
        for phrase in ("최대 5개", "틀리거나 오해", "제목·요약", "구체적인 장소", "질문", "[1]", "결론", "그대로 넣을 완성 문장"):
            self.assertIn(phrase, prompt)
        flag = {"original": "가격보다", "reason": "오해 가능", "fix": "계약금 지급보다"}
        calls = []

        def reviewer(value):
            calls.append(value)
            verdict = "RED FLAG" if len(calls) == 1 else "OK"
            red_flags = [flag] if len(calls) == 1 else []
            return job.parse_legal_response(json.dumps({
                "verdict": verdict,
                "reviewed_article_sha256": sha(value),
                "edits": [],
                "red_flags": red_flags,
            }, ensure_ascii=False), value)

        final, verdicts = job.review_article(article(), reviewer=reviewer)
        self.assertEqual(verdicts, ["RED FLAG", "OK"])
        self.assertIn("계약금 지급보다", final["report_md"])
        self.assertNotEqual(sha(calls[0]), sha(calls[1]))

    def test_second_red_flag_blocks(self):
        flag = {"original": "가격보다", "reason": "오해 가능", "fix": "계약금 지급보다"}

        def reviewer(value):
            original = "가격보다" if "가격보다" in value["report_md"] else "계약금 지급보다"
            return job.parse_legal_response(json.dumps({
                "verdict": "RED FLAG", "reviewed_article_sha256": sha(value), "edits": [],
                "red_flags": [{**flag, "original": original, "fix": "계약 전에"}],
            }, ensure_ascii=False), value)

        with self.assertRaisesRegex(job.PublicationBlocked, "second RED FLAG"):
            job.review_article(article(), reviewer=reviewer)

    def test_legal_subprocess_strips_sensitive_env_and_defaults_to_600_seconds(self):
        raw = json.dumps({
            "verdict": "OK", "reviewed_article_sha256": sha(article()), "edits": [], "red_flags": [],
        }, ensure_ascii=False)
        completed = subprocess.CompletedProcess([], 0, raw, "")
        with mock.patch.object(job.shutil, "which", return_value="/bin/hermes"), \
             mock.patch.object(job.subprocess, "run", return_value=completed) as run, \
             mock.patch.dict(job.os.environ, {
                 "PATH": "/bin", "SAFE_VALUE": "yes", "SUPABASE_URL": "secret", "GITHUB_TOKEN": "secret",
             }, clear=True):
            job.request_legal_review(article())
        self.assertEqual(run.call_args.kwargs["timeout"], 600)
        child_env = run.call_args.kwargs["env"]
        self.assertEqual(child_env["SAFE_VALUE"], "yes")
        self.assertFalse(any(key.startswith(("SUPABASE", "GITHUB")) for key in child_env))

    def test_every_export_also_renders_the_complex_pages(self):
        cms = SimpleNamespace(published_reports=lambda: [])
        for code in (0, 1):
            results = [SimpleNamespace(returncode=0), SimpleNamespace(returncode=code)]
            with mock.patch.object(job.subprocess, "run", side_effect=results) as run:
                if code:
                    with self.assertRaisesRegex(job.PublicationBlocked, "renderer"):
                        job.export_from_cms(Path("repo"), cms)
                else:
                    job.export_from_cms(Path("repo"), cms)
            self.assertEqual(run.call_args.args[0][1:], [str(Path("repo") / "scripts" / "songpa_apt_prices.py"), "render"])

    def test_export_allowlist_covers_exporter_linked_pages(self):
        for path in (
            "public/index.html", "public/disputes.html", "public/songpa-market-report.html",
            "public/jamsil-market-report.html", "public/gangnam-office-report.html",
            "public/apartments/jamsil-jugong-5.html",
        ):
            self.assertTrue(job.path_allowed(path, job.ALLOWED_EXPORT_PATHS), path)
        for path in ("../public/index.html", "/public/index.html", "public/../public/index.html"):
            self.assertFalse(job.path_allowed(path, job.ALLOWED_EXPORT_PATHS), path)

    def test_supabase_adapter_pages_all_rows_and_uses_existing_upsert(self):
        cms = job.SupabaseCMS({"SUPABASE_URL": "https://fixture.invalid", "SUPABASE_ANON_KEY": "fixture"})
        first_page = [{"slug": f"old-{index}"} for index in range(1000)]
        with mock.patch.object(job, "supabase_request", side_effect=[(200, first_page), (200, [{"slug": "last"}])]) as request:
            rows = cms.existing_articles("2026-12-22")
        self.assertEqual(len(rows), 1001)
        self.assertIn("offset=1000", request.call_args_list[1].kwargs["query"])
        with mock.patch.object(job, "upsert_report", return_value=(201, [{}])) as upsert:
            cms.publish(article())
        payload = upsert.call_args.args[0]
        self.assertEqual(payload["status"], "published")
        self.assertFalse(upsert.call_args.kwargs["overwrite"])

    def test_writers_choose_the_structure_but_sources_and_limits_stay(self):
        value = article()
        for old, new in zip(SECTIONS[:3], ("## 우리는 이렇게 봅니다", "## 숫자로 본 이유", "## 틀릴 수 있는 이유")):
            value["report_md"] = value["report_md"].replace(old, new)
        check = lambda item: job.validate_article(item, existing_articles=[], url_checker=lambda _: True, today=item["metadata"]["as_of"])
        self.assertEqual(check(value), [])
        value["report_md"] = value["report_md"].replace(SECTIONS[3], "## 끝")
        self.assertTrue(any("required section" in error for error in check(value)))

    def test_a_revision_keeps_its_address_and_first_date(self):
        value = article(slug="2026-08-23-jamsil-check")
        value["metadata"].update(published_at="2026-08-23", as_of="2026-12-22")
        check = lambda rows: job.validate_article(value, existing_articles=rows, url_checker=lambda _: True, today="2026-12-22")
        live = {"slug": value["slug"], "title": value["title"], "metadata": {"published_at": "2026-08-23"}}
        self.assertTrue(check([live]))
        value["metadata"]["modified_at"] = "2026-12-22"
        self.assertEqual(check([live]), [])
        self.assertIn("the article to revise does not exist", check([{"slug": "other", "title": "다른 글"}]))

    def test_a_failed_revision_puts_the_old_text_back(self):
        cms = job.RevisionCMS({"SUPABASE_URL": "https://fixture.invalid", "SUPABASE_ANON_KEY": "fixture"})
        old = {**article(), "title": "예전 제목", "updated_at": "2026-12-01T00:00:00+00:00"}
        with mock.patch.object(job, "supabase_request", side_effect=[(200, [old]), (200, [{}]), (200, [{}])]) as request:
            cms.publish(article())
            cms.draft(article()["slug"])
        change, undo = (call.args[3] for call in request.call_args_list[1:])
        self.assertEqual(change["title"], article()["title"])
        self.assertEqual(undo["title"], "예전 제목")
        self.assertNotIn("status", change)
        self.assertNotIn("slug", change)
        with mock.patch.object(job, "supabase_request", side_effect=[(200, [old]), (200, [])]):
            with self.assertRaisesRegex(job.PublicationBlocked, "changed meanwhile"):
                cms.publish(article())

    def test_a_cancelled_attempt_is_set_aside_so_the_article_can_be_retried(self):
        cms = job.SupabaseCMS({"SUPABASE_URL": "https://fixture.invalid", "SUPABASE_ANON_KEY": "fixture"})
        with mock.patch.object(job, "supabase_request", return_value=(204, None)) as request:
            cms.draft("2026-12-22-jamsil-check")
        change = request.call_args.args[3]
        self.assertEqual(change["status"], "draft")
        self.assertTrue(change["slug"].startswith("2026-12-22-jamsil-check-rolled-back-"))
        rows = [{"slug": change["slug"], "status": "draft"}, {"slug": "someone-else", "status": "draft"},
                {"slug": "live-rolled-back-1", "status": "published"}]
        with mock.patch.object(job, "supabase_request", return_value=(200, rows)):
            self.assertEqual([row["slug"] for row in cms.existing_articles("2026-12-22")], ["someone-else", "live-rolled-back-1"])

    def test_cms_insert_conflict_never_reconciles_as_our_write(self):
        cms = job.SupabaseCMS({"SUPABASE_URL": "https://fixture.invalid", "SUPABASE_ANON_KEY": "fixture"})
        with mock.patch.object(job, "upsert_report", side_effect=RuntimeError("HTTP 409 conflict")), \
             mock.patch.object(job, "supabase_request") as request:
            with self.assertRaisesRegex(job.PublicationBlocked, "slug already exists"):
                cms.publish(article())
        request.assert_not_called()

    def test_guard_is_scoped_and_cannot_rollback_on_its_own(self):
        completed = subprocess.CompletedProcess([], 0, "", "")
        with mock.patch.object(job.subprocess, "run", return_value=completed) as run:
            self.assertTrue(job._run_guard(Path("/repo")))
        self.assertIn("--no-rollback", run.call_args.args[0])
        self.assertEqual(run.call_args.kwargs["env"]["LOTTEREAL_PUBLIC_CONTENT_ONLY"], "1")

    def test_full_verification_runs_all_test_files_then_scoped_maintenance(self):
        completed = subprocess.CompletedProcess([], 0, "", "")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "tests").mkdir()
            (root / "tests" / "test_one.py").write_text("", encoding="utf-8")
            (root / "tests" / "test_one.mjs").write_text("", encoding="utf-8")
            with mock.patch.object(job, "run_all_test_files", return_value=True) as tests, \
                 mock.patch.object(job.subprocess, "run", return_value=completed) as run:
                self.assertTrue(job.run_all_verification(root))
        tests.assert_called_once_with(root)
        maintenance_call = run.call_args
        self.assertEqual(maintenance_call.args[0], [job.sys.executable, "scripts/maintenance_check.py"])
        self.assertEqual(maintenance_call.kwargs["env"]["LOTTEREAL_PUBLIC_CONTENT_ONLY"], "1")

    def test_site_status_distinguishes_absence_from_network_and_server_failures(self):
        url = job.public_report_url("2026-12-22-jamsil-check")
        missing = job.urllib.error.HTTPError(url, 404, "missing", {}, io.BytesIO())
        with mock.patch.object(job.urllib.request, "urlopen", side_effect=missing):
            self.assertEqual(job._site_status(url), job.PublicURLState.ABSENT)
        missing.close()
        unavailable = job.urllib.error.HTTPError(url, 503, "down", {}, io.BytesIO())
        with mock.patch.object(job.urllib.request, "urlopen", side_effect=unavailable):
            self.assertEqual(job._site_status(url), job.PublicURLState.UNKNOWN)
        unavailable.close()
        with mock.patch.object(job.urllib.request, "urlopen", side_effect=job.urllib.error.URLError("offline")):
            self.assertEqual(job._site_status(url), job.PublicURLState.UNKNOWN)

    def test_publication_lock_is_shared_across_linked_worktrees(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "root"
            linked = Path(tmp) / "linked"
            subprocess.run(["git", "init", "-b", "main", str(root)], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(root), "config", "user.email", "test@example.invalid"], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.name", "Test"], check=True)
            (root / "seed").write_text("x", encoding="utf-8")
            subprocess.run(["git", "-C", str(root), "add", "seed"], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-m", "seed"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(root), "worktree", "add", "-b", "linked", str(linked)], check=True, capture_output=True)
            with job._publication_lock(root):
                with self.assertRaisesRegex(job.PublicationBlocked, "already running"):
                    with job._publication_lock(linked):
                        pass

    def test_actual_exporter_in_temp_tree_changes_only_allowed_paths(self):
        source = Path(job.__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            shutil.copytree(source / "scripts", root / "scripts")
            shutil.copytree(source / "public", root / "public")
            value = article()
            value.update({
                "status": "published",
                "created_at": "2026-12-22T01:00:00+09:00",
                "updated_at": "2026-12-22T01:00:00+09:00",
            })
            input_path = root / "reports.json"
            input_path.write_text(json.dumps([value], ensure_ascii=False), encoding="utf-8")
            before = job.file_hashes(root / "public")
            subprocess.run(
                [*job.exporter_command(root, input_path), "--allow-shrink"],
                cwd=root, check=True, capture_output=True, text=True, timeout=120,
            )
            changed = job.changed_hash_paths(root / "public", before)
            self.assertTrue(changed)
            self.assertTrue(all(
                job.path_allowed(f"public/{path}", job.ALLOWED_EXPORT_PATHS) for path in changed
            ), changed)
            self.assertIn("index.html", changed)


class AutomaticPrepareReceiptTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / "repo"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-b", "main"], cwd=self.repo, check=True, capture_output=True)
        subprocess.run(["git", "config", "user.email", "test@example.invalid"], cwd=self.repo, check=True)
        subprocess.run(["git", "config", "user.name", "Offline Test"], cwd=self.repo, check=True)
        (self.repo / "seed.txt").write_text("seed\n", encoding="utf-8")
        subprocess.run(["git", "add", "seed.txt"], cwd=self.repo, check=True)
        subprocess.run(["git", "commit", "-m", "seed"], cwd=self.repo, check=True, capture_output=True)

    @staticmethod
    def reviewer(value):
        return job.parse_legal_response(json.dumps({
            "verdict": "OK", "reviewed_article_sha256": sha(value), "edits": [], "red_flags": [],
        }), value)

    def prepare(self):
        return job.prepare_article(
            article(), repo=self.repo, reviewer=self.reviewer, test_runner=lambda: True,
            existing_articles=[], url_checker=lambda _url: True, today="2026-12-22",
        )

    def test_receipt_is_bound_to_exact_revision_and_article_hash(self):
        prepared = self.prepare()
        self.assertEqual(prepared["article_sha256"], sha(prepared["article"]))
        self.assertEqual(job.validate_prepared_receipt(
            prepared, repo=self.repo, existing_articles=[], url_checker=lambda _url: True,
            today="2026-12-22",
        )["slug"], article()["slug"])

        changed_article = json.loads(json.dumps(prepared, ensure_ascii=False))
        changed_article["article"]["summary"] += " 변경"
        with self.assertRaisesRegex(job.PublicationBlocked, "content hash"):
            job.validate_prepared_receipt(
                changed_article, repo=self.repo, existing_articles=[], url_checker=lambda _url: True,
                today="2026-12-22",
            )

        (self.repo / "next.txt").write_text("next", encoding="utf-8")
        subprocess.run(["git", "add", "next.txt"], cwd=self.repo, check=True)
        subprocess.run(["git", "commit", "-m", "next"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaisesRegex(job.PublicationBlocked, "different code revision"):
            job.validate_prepared_receipt(
                prepared, repo=self.repo, existing_articles=[], url_checker=lambda _url: True,
                today="2026-12-22",
            )

    def test_review_failure_and_revision_change_during_prepare_fail_closed(self):
        tests = mock.Mock(return_value=True)
        with self.assertRaisesRegex(job.PublicationBlocked, "review failed"):
            job.prepare_article(
                article(), repo=self.repo,
                reviewer=lambda _value: (_ for _ in ()).throw(job.PublicationBlocked("review failed")),
                test_runner=tests, existing_articles=[], url_checker=lambda _url: True,
                today="2026-12-22",
            )
        tests.assert_not_called()

        def change_revision():
            (self.repo / "raced.txt").write_text("race", encoding="utf-8")
            subprocess.run(["git", "add", "raced.txt"], cwd=self.repo, check=True)
            subprocess.run(["git", "commit", "-m", "race"], cwd=self.repo, check=True, capture_output=True)
            return True

        with self.assertRaisesRegex(job.PublicationBlocked, "changed during prepare"):
            job.prepare_article(
                article(), repo=self.repo, reviewer=self.reviewer, test_runner=change_revision,
                existing_articles=[], url_checker=lambda _url: True, today="2026-12-22",
            )

    def test_all_test_files_are_independent_concurrent_jobs_and_budgets_fit_one_hour(self):
        tests = self.repo / "tests"
        tests.mkdir()
        (tests / "test_a.py").write_text("", encoding="utf-8")
        (tests / "test_b.mjs").write_text("", encoding="utf-8")
        completed = subprocess.CompletedProcess([], 0, "", "")
        with mock.patch.object(job.subprocess, "run", return_value=completed) as run:
            self.assertTrue(job.run_all_test_files(self.repo, timeout_per_file=17))
        commands = [call.args[0] for call in run.call_args_list]
        self.assertEqual(len(commands), 2)
        self.assertTrue(any(command[:4] == [job.sys.executable, "-B", "-m", "unittest"] for command in commands))
        self.assertTrue(any(command[:2] == ["node", "--test"] for command in commands))
        self.assertTrue(all(0 < call.kwargs["timeout"] <= 17 for call in run.call_args_list))
        combined = sum(job.PREPARE_STEP_TIMEOUTS.values()) + sum(job.PUBLISH_STEP_TIMEOUTS.values())
        self.assertLessEqual(combined, job.MAX_PHASE_SECONDS)


if __name__ == "__main__":
    unittest.main()
