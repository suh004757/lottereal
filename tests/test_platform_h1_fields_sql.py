from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / "docs" / "platform"


class H1FieldsSqlTest(unittest.TestCase):
    def read(self, name):
        return (PLATFORM / name).read_text(encoding="utf-8").lower()

    def test_lifecycle_files_are_complete_and_transactional(self):
        for name in ("apply-h1-fields.sql", "rollback-h1-fields.sql", "verify-h1-fields.sql"):
            sql = self.read(name)
            self.assertTrue(sql.lstrip().startswith("begin;"), name)
            self.assertIn("set local lock_timeout", sql, name)
            self.assertIn("set local statement_timeout", sql, name)
        self.assertTrue(self.read("apply-h1-fields.sql").rstrip().endswith("commit;"))
        self.assertTrue(self.read("rollback-h1-fields.sql").rstrip().endswith("commit;"))
        self.assertTrue(self.read("verify-h1-fields.sql").rstrip().endswith("rollback;"))

    def test_apply_enforces_exact_member_rules_without_breaking_either_p2_order(self):
        apply = self.read("apply-h1-fields.sql")
        for token in ("parking_basis", "floor_band", "fee_items", "fee_unitemized", "세대당", "건축물대장상 총", "비목별"):
            self.assertIn(token, apply)
        self.assertIn("to_regprocedure('public.pf_member_display_valid(jsonb,text)')", apply)
        self.assertIn("pf_h1_legacy_display_valid", apply)
        p2 = self.read("apply-p2-m1.sql")
        self.assertIn("pf_h1_display_valid((d - array['floor_band','parking_basis','fee_items','fee_unitemized','fee_includes'])", p2)

    def test_rollback_restores_legacy_h1_contract_and_verify_covers_both_orders(self):
        rollback = self.read("rollback-h1-fields.sql")
        self.assertIn("pf_h1_display_valid", rollback)
        verify = self.read("verify-h1-fields.sql")
        for token in ("legacy own", "enhanced own", "member", "h1 fields verify: ok"):
            self.assertIn(token, verify)


if __name__ == "__main__":
    unittest.main()