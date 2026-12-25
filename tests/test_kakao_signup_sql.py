"""Static regression guards for the 046 Kakao signup-hook migration."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / "docs" / "platform"


def read(name):
    return (PLATFORM / name).read_text(encoding="utf-8").lower()


class KakaoSignupSqlTest(unittest.TestCase):
    def setUp(self):
        self.apply = read("apply-046-kakao-signup.sql")
        self.verify = read("verify-046-kakao-signup.sql")
        self.rollback = read("rollback-046-kakao-signup.sql")

    def test_apply_and_rollback_keep_042_function_contract(self):
        signature = "public.hook_google_signup_only(event jsonb) returns jsonb"
        mode = "language sql immutable set search_path = pg_catalog"
        for sql in (self.apply, self.rollback):
            self.assertIn("begin;", sql)
            self.assertTrue(sql.rstrip().endswith("commit;"))
            self.assertIn(f"create or replace function {signature}", sql)
            self.assertIn(mode, sql)
            self.assertNotIn("drop function", sql)
            self.assertNotRegex(sql, r"\b(?:grant|revoke)\b")
            self.assertNotIn("security definer", sql)
            self.assertNotIn("identities", sql)

    def test_apply_is_fail_closed_and_allows_exactly_google_and_kakao(self):
        definition = re.search(
            r"create or replace function public\.hook_google_signup_only.*?\$\$;(?:\s*commit;)",
            self.apply,
            re.S,
        ).group(0)
        self.assertIn("provider' in ('google', 'kakao')", definition)
        self.assertIn("else jsonb_build_object('error'", definition)
        for provider in ("email", "github"):
            self.assertNotIn(f"'{provider}'", definition)

    def test_scripts_precheck_mode_acl_and_current_behavior(self):
        for sql in (self.apply, self.rollback):
            for required in (
                "to_regprocedure('public.hook_google_signup_only(jsonb)')",
                "p.provolatile = 'i'",
                "not p.prosecdef",
                "search_path=pg_catalog",
                "acl.grantee = 0",
                "has_function_privilege('anon'",
                "has_function_privilege('authenticated'",
                "has_function_privilege('service_role'",
                "has_function_privilege('supabase_auth_admin'",
                "unexpected signup hook behavior",
            ):
                self.assertIn(required, sql)

    def test_double_apply_is_rejected_and_rollback_restores_precondition(self):
        self.assertIn("if kakao_result = '{}'::jsonb then\n    raise exception '046 already applied'", self.apply)
        self.assertIn("kakao_result is distinct from old_denial", self.apply)
        self.assertIn("kakao_result is distinct from '{}'::jsonb", self.rollback)
        self.assertIn("provider' = 'google'", self.rollback)
        self.assertIn("reject" + "ed_result is distinct from old_denial", self.apply)
        self.assertIn("rejected_result is distinct from denial", self.rollback)

    def test_rollback_keeps_recorded_consent_and_allows_reapply(self):
        self.assertIn("check (consent_version in ('2026-12-25', '2026-12-25-kakao'))", self.apply)
        self.assertIn("if not exists (select 1 from public.pf_members where consent_version = '2026-12-25-kakao')", self.rollback)
        self.assertIn("elsif current_check is distinct from", self.apply)
        self.assertNotIn("delete from", self.rollback)

    def test_verify_is_read_only_and_checks_malformed_events(self):
        self.assertIn("set transaction read only;", self.verify)
        self.assertIn("rollback;", self.verify)
        self.assertNotIn("commit;", self.verify)
        self.assertIn("hook_google_signup_only('{}'::jsonb)", self.verify)
        self.assertIn("hook_google_signup_only(null)", self.verify)
        self.assertIn("provider policy is not fail closed", self.verify)
        self.assertIn("046 kakao signup verify: ok", self.verify)


if __name__ == "__main__":
    unittest.main()
