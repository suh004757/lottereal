"""Static guards for the Phase 2 M1 SQL (member offices and member listings).

Live behaviour is proven by docs/platform/verify-p2-m1.sql against the local synthetic
Supabase; these checks keep the files honest between those runs.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / "docs" / "platform"


def read(name):
    return (PLATFORM / name).read_text(encoding="utf-8")


def strip_comments(sql):
    return re.sub(r"--[^\n]*", "", sql)


class PhaseTwoM1SqlTest(unittest.TestCase):
    def setUp(self):
        self.apply = strip_comments(read("apply-p2-m1.sql")).lower()
        self.rollback = strip_comments(read("rollback-p2-m1.sql")).lower()
        self.verify = read("verify-p2-m1.sql").lower()

    def test_apply_is_additive_and_single_transaction(self):
        self.assertTrue(self.apply.lstrip().startswith("begin;"))
        self.assertTrue(self.apply.rstrip().endswith("commit;"))
        for banned in ("or replace", "cascade", "drop ", "truncate", "delete from", "property_listings",
                       "storage.", "auth.users", "pf_listing_verifications", "pf_listing_requests"):
            self.assertNotIn(banned, self.apply, banned)
        altered = set(re.findall(r"alter table public\.(\w+)", self.apply))
        created = set(re.findall(r"create table public\.(\w+)", self.apply))
        self.assertTrue(altered <= created, altered - created)
        self.assertTrue(all(name.startswith("pf_") for name in created))

    def test_every_created_object_is_dropped_by_rollback(self):
        functions = set(re.findall(r"create function public\.(\w+)", self.apply))
        dropped = set(re.findall(r"drop function public\.(\w+)", self.rollback))
        self.assertEqual(functions, dropped)
        tables = set(re.findall(r"create table public\.(\w+)", self.apply))
        self.assertEqual(tables, set(re.findall(r"drop table public\.(\w+)", self.rollback)))
        self.assertIn("drop view public.pf_public_member_listings", self.rollback)
        self.assertNotIn("cascade", self.rollback)
        self.assertIn("raise exception 'rollback-p2-m1 중단", self.rollback)
        for table in tables:
            self.assertIn(f"'{table}'", self.rollback, f"row guard misses {table}")

    def test_base_tables_are_closed_and_public_reads_one_view(self):
        self.assertRegex(self.apply, r"(?s)revoke all on public\.pf_offices,.*?from public, anon, authenticated, service_role;")
        self.assertNotRegex(self.apply, r"grant (select|insert|update|delete)[^;]*on (table )?public\.pf_(offices|office_|member_listings|member_listing_events|listing_reports)")
        anon_grants = re.findall(r"grant [^;]*to anon[^;]*;", self.apply)
        self.assertEqual(len(anon_grants), 2, anon_grants)
        self.assertTrue(any("pf_public_member_listings" in g for g in anon_grants))
        self.assertTrue(any("report_member_listing(uuid,text,text)" in g for g in anon_grants))

    def test_public_view_hides_evidence_and_joins_office_legal_fields(self):
        view = re.search(r"create view public\.pf_public_member_listings.*?;", self.apply, re.S).group(0)
        for private in ("mandate_basis", "price_basis", "posted_by", "status_reason", "notice_received_at"):
            self.assertNotIn(private, view)
        for legal in ("o.office_name", "o.address", "o.registration_no", "o.registered_phone", "o.representative"):
            self.assertIn(legal, view)
        self.assertIn("security_barrier", view)
        self.assertIn("l.status = 'active'", view)
        self.assertIn("interval '30 days'", view)
        self.assertIn("o.registry_status = '영업'", view)
        self.assertIn("업무정지", view)

    def test_security_definer_functions_pin_search_path_and_check_caller(self):
        for match in re.finditer(r"create function public\.(\w+)\((.*?)\$\$(.*?)\$\$;", self.apply, re.S):
            name, header, body = match.group(1), match.group(2), match.group(3)
            if "security definer" not in header:
                continue
            self.assertIn("set search_path = pg_catalog", header, name)
            if name.startswith("admin_") or name in ("pf_expire_member_listings", "pf_registry_targets"):
                self.assertRegex(body, r"pf_require_admin(_or_service)?\(\)", name)
            elif name.startswith("member_"):
                self.assertIn("pf_my_membership(", body, name)

    def test_assistants_cannot_post_and_evidence_is_required(self):
        self.assertIn("m.role = '중개보조원' then raise exception 'assistants cannot post'", self.apply)
        post = re.search(r"create function public\.member_post_listing.*?\$\$;", self.apply, re.S).group(0)
        self.assertIn("pf_my_membership(true)", post)
        self.assertIn("pf_require_posting_office", post)
        payload = re.search(r"create function public\.pf_check_listing_payload.*?\$\$;", self.apply, re.S).group(0)
        for check in ("pf_member_display_valid", "pf_valid_mandate", "pf_valid_price_basis", "'^member/' || office::text"):
            self.assertIn(check, payload)

    def test_reports_pause_and_deal_notices_block_resume(self):
        report = re.search(r"create function public\.report_member_listing.*?\$\$;", self.apply, re.S).group(0)
        self.assertIn("kind in ('거래완료','허위·과장')", report)
        self.assertIn("status = 'paused'", report)
        self.assertIn(">= 30", report)
        resume = re.search(r"create function public\.admin_resume_member_listing.*?\$\$;", self.apply, re.S).group(0)
        self.assertIn("l.notice_received_at is not null", resume)

    def test_audit_tables_are_append_only(self):
        self.assertIn("before update or delete on public.pf_member_listing_events", self.apply)
        self.assertIn("before update or delete on public.pf_office_events", self.apply)

    def test_service_role_is_read_from_the_jwt_not_current_user(self):
        helper = re.search(r"create function public\.pf_require_admin_or_service.*?\$\$;", self.apply, re.S).group(0)
        self.assertIn("auth.jwt()->>'role'", helper)
        self.assertNotIn("current_user", helper)

    def test_verify_script_is_synthetic_and_rolls_back(self):
        self.assertIn("begin;", self.verify)
        self.assertIn("rollback;", self.verify)
        self.assertNotIn("commit;", self.verify)
        self.assertNotRegex(self.verify, r"010-?\d{4}-?\d{4}")
        self.assertIn("p2-m1 verify: ok", self.verify)


if __name__ == "__main__":
    unittest.main()
