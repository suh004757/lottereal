from pathlib import Path
import unittest


REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"


class AdminUploadConsolidationTest(unittest.TestCase):
    def test_retired_routes_redirect_to_guarded_property_manager(self):
        for filename in ('intake.html', 'family-listings.html'):
            html = (PUBLIC / 'admin' / filename).read_text(encoding='utf-8')
            with self.subTest(filename=filename):
                self.assertIn('http-equiv="refresh" content="0; url=dashboard.html#properties"', html)
                self.assertIn('href="dashboard.html#properties"', html)
                self.assertNotIn('<script', html)

        dashboard = (PUBLIC / 'js' / 'admin-dashboard.js').read_text(encoding='utf-8')
        self.assertIn("currentAdmin.app_metadata?.role !== 'admin'", dashboard)
        self.assertIn("window.location.href = './login.html'", dashboard)

    def test_login_and_navigation_use_the_consolidated_dashboard(self):
        login = (PUBLIC / 'js' / 'admin-login.js').read_text(encoding='utf-8')
        nav = (PUBLIC / 'js' / 'adminNav.mjs').read_text(encoding='utf-8')
        dashboard = (PUBLIC / 'admin' / 'dashboard.html').read_text(encoding='utf-8')

        self.assertIn('window.location.href = `./dashboard.html${simple}${consumeAdminDeepLink()}`', login)
        deep_links = (PUBLIC / 'js' / 'adminDeepLinks.mjs').read_text(encoding='utf-8')
        self.assertIn("return parseAdminDeepLink(hash) ? hash : '#dashboard'", deep_links)
        for retired in ('intake.html', 'family-listings.html'):
            self.assertNotIn(retired, nav)
            self.assertNotIn(f'href="{retired}"', dashboard)
        self.assertIn("['properties','우리 매물',", nav)
        self.assertNotIn('id="addPropertyBtn"', dashboard)  # The menu holds the one '매물 올리기'.

    def test_only_retired_ui_assets_are_removed(self):
        for relative in (
            'js/admin-intake-page.js',
            'js/family-listings-page.js',
            'css/admin-intake.css',
            'css/family-listings.css',
        ):
            with self.subTest(relative=relative):
                self.assertFalse((PUBLIC / relative).exists())

        for relative in (
            'js/adminIntake.mjs',
            'js/familyListing.mjs',
            'js/services/adminIntakeAdapter.js',
            'js/services/adminIntakeImageAdapter.js',
            'js/services/familyListingAdapter.js',
            'admin/report-editor.html',
        ):
            with self.subTest(relative=relative):
                self.assertTrue((PUBLIC / relative).exists())

    def test_jamsilsari_admin_flows_remain_in_navigation(self):
        nav = (PUBLIC / 'js' / 'adminNav.mjs').read_text(encoding='utf-8')
        self.assertIn('집 내놓기 요청', nav)
        self.assertNotIn('전화·방문 접수', nav)
        dashboard = (PUBLIC / 'admin' / 'dashboard.html').read_text(encoding='utf-8')
        self.assertIn('id="pf-intake-section"', dashboard)
        self.assertIn('아직 전화·방문 접수 화면을 열 수 없습니다.', dashboard)
        self.assertNotIn("['pf-listings','잠실살이에 올리기']", nav)


if __name__ == '__main__':
    unittest.main()
