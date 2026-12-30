from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class ListingSeparationIntegrationTests(unittest.TestCase):
    def test_detail_routes_to_public_jamsilsari_but_keeps_the_fallback_link(self):
        detail = (PUBLIC / "js/listingDetail.js").read_text(encoding="utf-8")
        self.assertIn("getLotteRealPublicPresentation", detail)
        self.assertIn("이 집은 잠실살이에서 볼 수 있습니다", detail)
        self.assertIn("window.location.replace(jamsilsariDetailUrl(id))", detail)

    def test_cross_link_reuses_existing_design(self):
        listing_page = (PUBLIC / "listings.html").read_text(encoding="utf-8")
        self.assertIn('class="lr-btn lr-btn--primary" data-listings-redirect', listing_page)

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
