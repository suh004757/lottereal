import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class AdminReviewStage2Tests(unittest.TestCase):
    def setUp(self):
        self.html = (PUBLIC / "admin" / "dashboard.html").read_text(encoding="utf-8")
        self.dashboard = (PUBLIC / "js" / "admin-dashboard.js").read_text(encoding="utf-8")
        self.platform = (PUBLIC / "js" / "adminPlatform.js").read_text(encoding="utf-8")
        self.today = (PUBLIC / "js" / "adminToday.mjs").read_text(encoding="utf-8")
        self.nav = (PUBLIC / "js" / "adminNav.mjs").read_text(encoding="utf-8")
        self.css = "\n".join(
            (PUBLIC / "css" / name).read_text(encoding="utf-8")
            for name in ("admin-dashboard.css", "admin-navigation.css", "admin-workspace.css")
        )

    def test_listing_form_has_four_named_groups_and_inline_errors(self):
        for legend in ("기본 정보", "가격", "설명과 사진", "연락처"):
            self.assertIn(f">{legend}</legend>", self.html)
        for field in ("title", "transactionType", "price", "deposit", "monthlyRent", "address", "contactEmail"):
            self.assertIn(f'data-field-error="{field}"', self.html)
        self.assertIn("admin-listing-form-sections", self.html)

    def test_dirty_listing_close_is_confirmed_and_actions_are_collapsed(self):
        self.assertIn("hasUnsavedListingChanges", self.dashboard)
        self.assertIn("저장하지 않고 닫을까요?", self.dashboard)
        self.assertIn("admin-listing-more", self.dashboard)
        self.assertIn("더 보기", self.dashboard)

    def test_today_filter_and_preparation_navigation_contracts_are_visible(self):
        self.assertIn('id="listingAgeFilter"', self.html)
        self.assertIn('value="30"', self.html)
        self.assertIn("onListingFilter", self.dashboard)
        self.assertIn("setPendingCount", self.nav)
        self.assertIn("setFeatureAvailable", self.nav)
        self.assertIn("data-admin-preparation-count", self.nav)
        self.assertIn("group.open = false", self.nav)

    def test_preparation_screens_explain_purpose_and_opening_condition(self):
        for section in ("pf-requests", "pf-intake", "pf-contracts", "pf-offices", "pf-member-queue"):
            self.assertIn(f'data-feature-description="{section}"', self.html)
            self.assertIn("기능이 열리면", self.html[self.html.index(f'data-feature-description="{section}"'):])

    def test_copy_audit_removes_review_terms_from_requested_surfaces(self):
        combined = "\n".join((self.html, self.dashboard, self.platform, self.today))
        for forbidden in ("H6", "대리 접수", "집계 미확인", "중단 대기", "반려", "리포트", "업데이트하는 중", "등록되었습니다"):
            self.assertNotIn(forbidden, combined, forbidden)
        self.assertNotIn("확인 못 함", combined)
        self.assertIn("확인 등급", combined)

    def test_visual_regressions_have_explicit_css_contracts(self):
        self.assertIn("overflow-wrap: anywhere", self.css)
        self.assertIn(".admin-user-info > div", self.css)
        self.assertIn(".admin-today a", self.css)
        self.assertIn("text-decoration", self.css)
        self.assertNotIn(".admin-nav__item.active", self.css)
        self.assertIn("[aria-current=\"page\"]", self.css)


if __name__ == "__main__":
    unittest.main()
