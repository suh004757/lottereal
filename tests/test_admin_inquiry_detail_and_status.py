import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'


class AdminInquiryDetailAndStatusTests(unittest.TestCase):
    def test_detail_message_uses_readable_light_theme_typography(self):
        css = (PUBLIC / 'css' / 'admin-board.css').read_text(encoding='utf-8')
        self.assertIn('.board-detail-table', css)
        self.assertIn('color: var(--admin-text)', css)
        self.assertIn('font-size: var(--admin-font-size-body)', css)
        self.assertIn('line-height: 1.6', css)
        self.assertIn('white-space: pre-wrap', css)
        self.assertNotIn('color: #e2e8f0', css)
        self.assertIn('.board-error', css)

    def test_dashboard_refreshes_auth_before_admin_operations(self):
        auth = (PUBLIC / 'js' / 'services' / 'authService.js').read_text(encoding='utf-8')
        dashboard = (PUBLIC / 'js' / 'admin-dashboard.js').read_text(encoding='utf-8')
        self.assertIn('export async function refreshAdminSession()', auth)
        self.assertIn('client.auth.refreshSession()', auth)
        self.assertIn('refreshAdminSession', dashboard)
        self.assertIn('await refreshAdminSession();', dashboard)

    def test_status_update_surfaces_failure_and_does_not_silently_reload(self):
        html = (PUBLIC / 'admin' / 'dashboard.html').read_text(encoding='utf-8')
        inquiry = (PUBLIC / 'js' / 'adminInquiryBoard.mjs').read_text(encoding='utf-8')
        backend = (PUBLIC / 'js' / 'services' / 'backendAdapter.js').read_text(encoding='utf-8')
        self.assertIn('data-inquiry-board', html)
        self.assertNotIn('inquiryModal', html)
        self.assertIn("unread:'새 문의',read:'확인함'", inquiry)
        # Both a refusal and an unknown result are shown as errors, and nothing after them runs.
        self.assertRegex(inquiry, r"message\(saveResultUnknown\(error\) \? '상태가 바뀌었는지 확인하지 못했습니다\.[^']*'\s*"
                                  r": '상태를 저장하지 못했습니다\. 다시 눌러 주세요\.',true\);\s*return;")
        self.assertIn('if (!await updateInquiryStatus(row.id,next)) throw new Error', inquiry)
        self.assertIn("throw error;", backend)


if __name__ == '__main__':
    unittest.main()
