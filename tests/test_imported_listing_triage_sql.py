"""Static guards for imported-listing triage migration 067."""
from pathlib import Path
import unittest


PLATFORM = Path(__file__).parents[1] / "docs" / "platform"


class ImportedListingTriageSqlTests(unittest.TestCase):
    def read(self, name: str) -> str:
        return (PLATFORM / name).read_text(encoding="utf-8").lower()

    def test_apply_uses_distinct_outcomes_and_admin_only_rpc(self):
        sql = self.read("apply-067-imported-listing-triage.sql")
        self.assertTrue(sql.lstrip().startswith("-- 067:"))
        self.assertTrue(sql.rstrip().endswith("commit;"))
        self.assertIn("('waiting','posted','ended','later')", sql)
        self.assertIn("set status='later' where status='skipped'", sql)
        self.assertIn("security definer set search_path = pg_catalog", sql)
        self.assertIn("from public,anon,authenticated,service_role", sql)
        self.assertIn("to authenticated", sql)

    def test_rollback_preserves_rows_and_restores_legacy_vocabulary(self):
        sql = self.read("rollback-067-imported-listing-triage.sql")
        self.assertTrue(sql.rstrip().endswith("commit;"))
        self.assertNotIn("delete from public.pf_imported_listings", sql)
        self.assertNotIn("drop table", sql)
        self.assertIn("set status='skipped' where status in ('ended','later')", sql)
        self.assertIn("('waiting','posted','skipped')", sql)

    def test_verify_exercises_reversible_rpc_states_and_permissions(self):
        sql = self.read("verify-067-imported-listing-triage.sql")
        self.assertTrue(sql.rstrip().endswith("rollback;"))
        for status in ("'ended'", "'waiting'", "'later'"):
            self.assertIn(f"admin_set_imported_listing(target,{status})", sql)
        self.assertIn("not has_function_privilege('anon'", sql)
        self.assertIn("has_function_privilege('authenticated'", sql)
        self.assertIn("not has_function_privilege('service_role'", sql)


if __name__ == "__main__":
    unittest.main()
