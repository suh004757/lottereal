"""Static security guards for private member-office photo delivery."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / "docs" / "platform"
EDGE = ROOT / "supabase" / "functions" / "member-photo" / "index.ts"
HANDLER = ROOT / "supabase" / "functions" / "member-photo" / "handler.mjs"


class MemberPhotoSqlTest(unittest.TestCase):
    def setUp(self):
        self.apply = (PLATFORM / "apply-office-member-photos.sql").read_text(encoding="utf-8").lower()
        self.rollback = (PLATFORM / "rollback-office-member-photos.sql").read_text(encoding="utf-8").lower()
        self.verify = (PLATFORM / "verify-office-member-photos.sql").read_text(encoding="utf-8").lower()
        self.edge = EDGE.read_text(encoding="utf-8") + HANDLER.read_text(encoding="utf-8")

    def test_apply_creates_one_private_upload_only_bucket(self):
        self.assertTrue(self.apply.lstrip().startswith("begin;"))
        self.assertTrue(self.apply.rstrip().endswith("commit;"))
        self.assertIn("'jamsilsari-member-photos'", self.apply)
        self.assertRegex(self.apply, r"values\s*\([^;]*false[^;]*array\['image/jpeg'\]")
        self.assertIn("create policy js_member_photos_insert", self.apply)
        self.assertNotRegex(self.apply, r"create policy[^;]+for (select|update|delete)")
        self.assertNotIn("public = true", self.apply)

    def test_upload_authorization_is_office_scoped_and_cannot_overwrite(self):
        self.assertIn("pf_my_membership(true)", self.apply)
        self.assertIn("pf_require_posting_office", self.apply)
        self.assertIn("membership.office_id::text", self.apply)
        self.assertIn("for insert to authenticated", self.apply)
        self.assertNotIn("upsert", self.apply)

    def test_edge_rechecks_public_listing_for_every_exact_object_request(self):
        for required in (
            "pf_public_member_listings",
            "photo_paths",
            "SUPABASE_SERVICE_ROLE_KEY",
            "Cache-Control",
            "no-store",
            "resolveMemberPhotoPath",
        ):
            self.assertIn(required, self.edge)
        self.assertNotIn("createSignedUrl", self.edge)
        self.assertNotIn("/object/list/", self.edge)
        self.assertNotRegex(self.edge, r"service[_-]?role[^\n]+(body|json|response)")

    def test_rollback_is_exact_and_refuses_to_discard_objects(self):
        self.assertIn("storage.objects", self.rollback)
        self.assertIn("raise exception", self.rollback)
        self.assertIn("drop policy js_member_photos_insert", self.rollback)
        self.assertIn("drop function public.member_photo_upload_allowed", self.rollback)
        self.assertIn("delete from storage.buckets", self.rollback)
        self.assertNotIn("cascade", self.rollback)

    def test_verify_checks_private_acl_and_rolls_back_fixture_checks(self):
        for required in (
            "public is false",
            "js_member_photos_insert",
            "member_photo_upload_allowed",
            "for select",
            "for update",
            "for delete",
            "office-member-photos verify: ok",
        ):
            self.assertIn(required, self.verify)
        self.assertNotIn("commit;", self.verify)


if __name__ == "__main__":
    unittest.main()
