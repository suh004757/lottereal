from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class AlertConnectFrontendTests(unittest.TestCase):
    def test_public_connect_surface_is_narrow_and_not_admin_bootstrapped(self):
        html = (PUBLIC / "admin" / "alert-connect.html").read_text(encoding="utf-8")
        script = (PUBLIC / "js" / "alertConnect.mjs").read_text(encoding="utf-8")
        config = (PUBLIC / "js" / "alertConfig.mjs").read_text(encoding="utf-8")
        self.assertIn('name="referrer" content="no-referrer"', html)
        self.assertIn('name="robots" content="noindex, nofollow, noarchive"', html)
        self.assertIn("default-src 'self'", html)
        self.assertNotIn("admin-dashboard.js", html)
        self.assertNotIn("adminNav", html)
        self.assertRegex(config, r"KAKAO_REST_API_KEY: '(?:[0-9a-f]{32})?'")
        self.assertNotIn('SECRET', config.upper())
        self.assertIn("REDIRECT_URI: 'https://lottes.co.kr/admin/alert-connect.html'", config)
        self.assertIn("SCOPE: 'talk_message'", config)
        self.assertIn("crypto.getRandomValues", script)
        self.assertIn("sessionStorage.setItem", script)
        entry = (PUBLIC / "js" / "alert-connect-entry.js").read_text(encoding="utf-8")
        self.assertIn("history.replaceState", entry)
        self.assertLess(html.index('alert-connect-entry.js'), html.index('alert-connect.css'))
        self.assertIn("p_invite: invite, p_code: code", script)
        self.assertNotIn("innerHTML", script)

    def test_admin_rpc_contract_statuses_and_menu_are_wired(self):
        page = (PUBLIC / "admin" / "alert-recipients.html").read_text(encoding="utf-8")
        boot = (PUBLIC / "js" / "admin-alert-recipients.js").read_text(encoding="utf-8")
        controller = (PUBLIC / "js" / "adminAlertRecipients.mjs").read_text(encoding="utf-8")
        nav = (PUBLIC / "js" / "adminNav.mjs").read_text(encoding="utf-8")
        self.assertIn("admin_alert_list", boot)
        self.assertIn("admin_alert_invite", boot)
        self.assertIn("{ p_name: name, p_label: label }", boot)
        self.assertIn("admin_alert_stop", boot)
        self.assertIn("user?.app_metadata?.role !== 'admin'", boot)
        self.assertIn("alert-recipients.html", nav)
        for label in ("링크 보냄", "연결 중", "받는 중", "끊김", "링크 만료"):
            self.assertIn(label, controller)
        self.assertIn("24시간", page)
        self.assertNotIn("innerHTML", controller)


if __name__ == "__main__":
    unittest.main()
