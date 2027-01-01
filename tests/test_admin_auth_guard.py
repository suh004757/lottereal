from pathlib import Path
import hashlib
import unittest

REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"


class AdminAuthGuardTest(unittest.TestCase):
    def test_admin_signout_clears_building_handoffs(self):
        source = (PUBLIC / 'js' / 'services' / 'authService.js').read_text(encoding='utf-8')
        logout = source.split('export async function signOutAdmin', 1)[1].split('export async function', 1)[0]
        self.assertIn('clearBuildingTransfers();', logout)

    def test_login_redirects_admin_to_dashboard_landing_and_rejects_non_admin(self):
        source = (PUBLIC / 'js' / 'admin-login.js').read_text(encoding='utf-8')
        self.assertIn("app_metadata?.role === 'admin'", source)
        self.assertIn('consumeAdminDeepLink', source)
        self.assertIn('window.location.href = `./dashboard.html${simple}${consumeAdminDeepLink()}`', source)

    def test_google_only_login_is_minimal_and_keeps_runtime_admin_guard(self):
        html = (PUBLIC / 'admin' / 'login.html').read_text(encoding='utf-8')
        login = (PUBLIC / 'js' / 'admin-login.js').read_text(encoding='utf-8')
        auth = (PUBLIC / 'js' / 'services' / 'authService.js').read_text(encoding='utf-8')
        css_path = PUBLIC / 'css' / 'admin-login.css'
        self.assertTrue(css_path.exists(), 'Google-only login stylesheet is missing')
        css = css_path.read_text(encoding='utf-8')

        self.assertIn('id="googleLoginButton"', html)
        button = html.split('id="googleLoginButton"', 1)[1].split('>', 1)[0]
        self.assertNotIn('hidden', button)
        self.assertIn('disabled', button)
        self.assertIn('Google 계정으로 계속', html)
        self.assertIn('허용된 관리자 계정만 관리 화면에 접근할 수 있습니다.', html)
        self.assertIn('href="../index.html"', html)
        self.assertIn('../css/admin-login.css', html)

        for forbidden in (
            'id="adminLoginForm"',
            'type="email"',
            'type="password"',
            'googleLoginDivider',
            'geoButton',
            'logoutButton',
            'sessionStatus',
            'admin-checklist',
        ):
            self.assertNotIn(forbidden, html)
        for forbidden in ('signInAdmin,', 'new FormData', 'navigator.geolocation', 'setInterval'):
            self.assertNotIn(forbidden, login)

        self.assertIn('isGoogleSignInAvailable', login)
        self.assertIn('signInAdminWithGoogle', login)
        self.assertIn("provider: 'google'", auth)
        self.assertIn("new URL('./login.html', window.location.href).href", auth)
        self.assertIn("'/auth/v1/settings'", auth)
        self.assertIn("app_metadata?.role === 'admin'", login)
        self.assertIn('min-height: 44px', css)
        self.assertIn('width: min(100%, 460px)', css)


    def test_advanced_dashboard_rejects_authenticated_non_admin(self):
        source = (PUBLIC / 'js' / 'admin-dashboard.js').read_text(encoding='utf-8')
        self.assertIn("currentAdmin.app_metadata?.role !== 'admin'", source)
        self.assertIn('await signOutAdmin()', source)

    def test_advanced_dashboard_does_not_interpolate_database_values_into_html(self):
        source = (PUBLIC / 'js' / 'admin-dashboard.js').read_text(encoding='utf-8')
        self.assertNotIn('tr.innerHTML = `', source)
        self.assertNotIn('inquiryFields.status.innerHTML', source)
        self.assertIn('.textContent =', source)

    def test_admin_preview_pins_a_self_hosted_patched_dompurify(self):
        vendor = PUBLIC / 'js' / 'vendor' / 'dompurify-3.4.15.min.js'
        self.assertEqual(
            hashlib.sha256(vendor.read_bytes()).hexdigest(),
            'f263b05369e050fa175d4ecb9c9358eb4253602d510297adfb31df48b2f1c4d5'
        )
        for relative in ('admin/dashboard.html', 'admin/report-editor.html'):
            html = (PUBLIC / relative).read_text(encoding='utf-8')
            self.assertIn('../js/vendor/dompurify-3.4.15.min.js', html)
            self.assertNotIn('cdn.jsdelivr.net/npm/dompurify', html)
            self.assertNotIn('dompurify@3.0.6', html)

    def test_database_policies_require_admin_and_keep_admin_chat_private(self):
        migration = (REPO / 'supabase' / 'migrations' / '007_secure_admin_operations_rls.sql').read_text(encoding='utf-8')
        self.assertGreaterEqual(migration.count("auth.jwt() -> 'app_metadata' ->> 'role' = 'admin'"), 8)
        self.assertIn("metadata ->> 'intake_source' is distinct from 'admin-chat'", migration)
        self.assertIn("status = 'draft'", migration)
        self.assertIn("metadata ->> 'publish_approved'", migration)
        self.assertIn('market_reports_public_published_select', migration)
        self.assertIn('property_listings_public_select', migration)
        self.assertIn('inquiries_public_insert', migration)
        self.assertNotIn('grant insert on table public.property_listings to anon', migration.lower())

        lock_migration = (REPO / 'supabase' / 'migrations' / '008_lock_admin_intake_provenance.sql').read_text(encoding='utf-8')
        self.assertIn("old.metadata ->> 'intake_source' = 'admin-chat'", lock_migration.lower())
        self.assertIn("new.metadata ->> 'intake_source' is distinct from 'admin-chat'", lock_migration.lower())
        self.assertIn("new.status is distinct from 'draft'", lock_migration.lower())
        self.assertIn("raise exception", lock_migration.lower())


if __name__ == '__main__':
    unittest.main()
