from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class ListingSeparationIntegrationTests(unittest.TestCase):
    def test_public_list_and_detail_use_shared_fail_open_separation(self):
        backend = (PUBLIC / "js/services/backendAdapter.js").read_text(encoding="utf-8")
        listing_page = (PUBLIC / "js/listingsPage.js").read_text(encoding="utf-8")
        detail = (PUBLIC / "js/listingDetail.js").read_text(encoding="utf-8")
        self.assertIn("separateLotteRealListings(supabase, listings)", backend)
        self.assertIn("getLotteRealListingChannel", detail)
        self.assertIn("이 집은 잠실살이에서 볼 수 있습니다", detail)
        self.assertIn("jamsilsariDetailUrl(id)", detail)
        self.assertIn("shouldShowJamsilsariLink", listing_page)
        self.assertIn("잠실·신천·송파동 집은 잠실살이에서 보기", listing_page)

    def test_cross_link_switch_defaults_off_and_reuses_existing_design(self):
        config = (PUBLIC / "js/config/appConfig.js").read_text(encoding="utf-8")
        listing_page = (PUBLIC / "js/listingsPage.js").read_text(encoding="utf-8")
        self.assertIn("JAMSILSARI_LINK_ENABLED: parseBoolean", config)
        self.assertNotIn("JAMSILSARI_LINK_ENABLED: true", config)
        self.assertIn("crossLink.className = 'lr-link'", listing_page)

    def test_three_existing_live_listings_are_required_by_synthetic_rehearsal(self):
        rehearsal = (ROOT / "scripts/listing_separation_rehearsal.mjs").read_text(encoding="utf-8")
        self.assertIn("const required = ['삼공', '용산', '단기'];", rehearsal)
        self.assertIn("fixtureLiveListings: required.length", rehearsal)
        self.assertTrue((PUBLIC / "songpa-samgong-building.html").exists())
        self.assertTrue((PUBLIC / "songpa-short-term-rental.html").exists())

    def test_timing_gap_sql_is_a_non_destructive_unapplied_draft(self):
        sql = (ROOT / "docs/platform/listing-channel-reservation.draft.sql").read_text(encoding="utf-8").lower()
        self.assertIn("draft only", sql)
        self.assertIn("add column publication_channel", sql)
        self.assertIn("create view public.lottereal_public_listings", sql)
        self.assertIn("where publication_channel = 'lotte'", sql)
        for forbidden in ("update public.property_listings", "delete from", "truncate", "drop table"):
            self.assertNotIn(forbidden, sql)


if __name__ == "__main__":
    unittest.main()
