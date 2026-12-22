from pathlib import Path
import unittest


REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"


class AdminDashboardVisualConsistencyTest(unittest.TestCase):
    def test_properties_deep_link_is_activated(self):
        script = (PUBLIC / 'js' / 'admin-dashboard.js').read_text(encoding='utf-8')
        self.assertIn('window.location.hash', script)
        self.assertIn("window.addEventListener('hashchange'", script)
        self.assertIn("activateSection('properties')", script)

    def test_advanced_dashboard_uses_shared_admin_visual_tokens(self):
        html = (PUBLIC / 'admin' / 'dashboard.html').read_text(encoding='utf-8')
        dashboard_css = (PUBLIC / 'css' / 'admin-dashboard.css').read_text(encoding='utf-8')
        theme_css = (PUBLIC / 'css' / 'admin-theme.css').read_text(encoding='utf-8')
        workspace_css = (PUBLIC / 'css' / 'admin-workspace.css').read_text(encoding='utf-8')
        self.assertIn('Noto+Sans+KR', theme_css)
        self.assertNotIn('Noto+Serif+KR', html)
        self.assertIn('--admin-bg: #F5F6F8', theme_css)
        self.assertIn('--admin-card: #FFFFFF', theme_css)
        self.assertIn('--admin-accent: #1F45A6', theme_css)
        self.assertIn('"Noto Sans KR"', theme_css)
        self.assertNotIn('Noto Serif', dashboard_css)
        self.assertIn('min-height: 44px', workspace_css)


if __name__ == '__main__':
    unittest.main()