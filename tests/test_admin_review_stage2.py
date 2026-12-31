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

    def test_listing_form_has_step_groups_and_inline_errors(self):
        for step, heading in enumerate(("가지고 있는 글이 있으면 붙여 넣으세요", "집 정보", "가격", "사진과 설명", "어디에 보일까요?")):
            self.assertRegex(self.html, rf'data-step="{step}"[^>]*><legend>{heading.rstrip("?")}')
        for field in ("title", "transactionType", "price", "deposit", "monthlyRent", "address", "contactEmail"):
            self.assertIn(f'data-field-error="{field}"', self.html)
        self.assertIn("admin-listing-form-sections", self.html)

    def test_dirty_listing_close_is_confirmed_and_record_actions_are_in_editor(self):
        self.assertIn("hasUnsavedListingChanges", self.dashboard)
        self.assertIn("저장하지 않고 닫을까요?", self.dashboard)
        self.assertIn("data-editor-record-actions", self.html)
        self.assertIn("data-editor-close", self.html)

    def test_today_filter_and_preparation_navigation_contracts_are_visible(self):
        self.assertIn('id="listingAgeFilter"', self.html)
        self.assertIn('value="30"', self.html)
        self.assertIn("onListingFilter", self.dashboard)
        self.assertIn("setPendingCount", self.nav)
        self.assertIn("shared-admin-nav__tabs", self.nav)
        self.assertIn("Number.isSafeInteger(value)", self.nav)
        for area in ("매물", "손님", "업무 도구", "사이트 운영", "사무소와 회원"):
            self.assertIn(f"'{area}'", self.nav)
        self.assertIn("aria-current", self.nav)
        self.assertNotIn("pf-intake", self.nav)
        self.assertNotIn("pf-contracts", self.nav)

    def test_only_unopened_preparation_screens_describe_opening_condition(self):
        for section in ("pf-intake", "pf-contracts"):
            self.assertIn(f'data-feature-description="{section}"', self.html)
            self.assertRegex(self.html, rf'data-feature-description="{section}">아직 [^<]+열 수 없습니다')
        for section in ("pf-requests", "pf-offices", "pf-member-queue"):
            start = self.html.index(f'data-feature-description="{section}"')
            description = self.html[start:self.html.index("</p>", start)]
            self.assertNotIn("기능이 열리면", description)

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
        self.assertIn(".admin-nav__item[aria-current]", self.css)


if __name__ == "__main__":
    unittest.main()
