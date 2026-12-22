import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scripts import daily_article_job as job


SECTIONS = (
    "## 오늘의 관찰",
    "## Thesis Tree 영향",
    "## 확인할 데이터",
    "## 면책 고지",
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
        "metadata": {"as_of": "2026-12-22", "published_at": "2026-12-22"},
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

    def publish(self, value):
        self.article = value
        self.state = "published"

    def draft(self, _slug):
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
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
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
            target = self.repo / "content" / "daily" / f"{value['slug']}.json"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")

        return job.rehearse_publication(
            self.validated,
            repo=self.repo,
            cms=self.cms,
            exporter=export,
            test_runner=lambda: fail_at != "tests",
            push_runner=(lambda: False) if fail_at == "push" else None,
            guard_runner=lambda: fail_at != "guard",
        )

    def test_ok_and_edit_publish_once_in_temporary_git_and_mock_cms(self):
        result = self.run_case()
        self.assertEqual(result["published"], 1)
        self.assertEqual(self.cms.state, "published")
        remote_log = subprocess.run(
            ["git", "--git-dir", str(self.remote), "log", "--format=%s", "main", "-1"],
            check=True, text=True, capture_output=True,
        ).stdout
        self.assertIn("[verified] Publish daily article", remote_log)

        self.setUp()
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
                self.setUp()
                result = self.run_case(fail_at)
                self.assertEqual(result["published"], 0)
                self.assertEqual(self.cms.state, "draft")

    def test_rehearsal_refuses_non_main_or_dirty_checkout(self):
        subprocess.run(["git", "checkout", "-b", "other"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaises(job.PublicationBlocked):
            self.run_case()
        subprocess.run(["git", "checkout", "main"], cwd=self.repo, check=True, capture_output=True)
        (self.repo / "dirty.txt").write_text("dirty", encoding="utf-8")
        with self.assertRaises(job.PublicationBlocked):
            self.run_case()

    def test_rehearsal_refuses_preexisting_unpushed_commit(self):
        (self.repo / "ahead.txt").write_text("ahead", encoding="utf-8")
        subprocess.run(["git", "add", "ahead.txt"], cwd=self.repo, check=True)
        subprocess.run(["git", "commit", "-m", "unrelated"], cwd=self.repo, check=True, capture_output=True)
        with self.assertRaises(job.PublicationBlocked):
            self.run_case()


class EntrypointSafetyTests(unittest.TestCase):
    def test_cli_has_no_production_publish_mode(self):
        source = Path(job.__file__).read_text(encoding="utf-8")
        self.assertIn("prepare-only", source)
        self.assertNotIn("SUPABASE_SERVICE_ROLE_KEY", source)
        self.assertNotIn("git push origin HEAD:main", source)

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
            self.assertTrue(all(call.kwargs["timeout"] == 120 for call in runner.call_args_list))


if __name__ == "__main__":
    unittest.main()
