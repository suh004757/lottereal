import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'


class AdminInquiryTableReadabilityTests(unittest.TestCase):
    def test_inquiry_table_has_dedicated_layout_contract(self):
        html = (PUBLIC / 'admin' / 'dashboard.html').read_text(encoding='utf-8')
        self.assertIn('admin-board.css', html)
        self.assertIn('data-inquiry-board', html)
        self.assertNotIn('admin-inquiry-table', html)

    def test_inquiry_table_preserves_columns_on_desktop_and_reflows_on_mobile(self):
        css = (PUBLIC / 'css' / 'admin-board.css').read_text(encoding='utf-8')
        self.assertIn('.board-list-table th', css)
        self.assertIn('@media (max-width: 720px)', css)
        self.assertIn('grid-template-columns: repeat(12,minmax(0,1fr))', css)
        self.assertIn('min-height: 48px', css)
        self.assertNotIn('overflow-x: auto', css)

    def test_dashboard_uses_plain_text_summary_in_the_list(self):
        inquiry = (PUBLIC / 'js' / 'adminInquiryBoard.mjs').read_text(encoding='utf-8')
        board = (PUBLIC / 'js' / 'adminBoard.mjs').read_text(encoding='utf-8')
        self.assertIn('row.listing_title?.trim() || row.related_listing?.title || row.message?.trim().split', inquiry)
        self.assertIn('node.textContent = text', board)
        self.assertNotIn('innerHTML', board)


if __name__ == '__main__':
    unittest.main()
