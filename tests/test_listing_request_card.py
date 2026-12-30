import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"


class ListingRequestRoutingTests(unittest.TestCase):
    def test_home_requests_go_to_jamsilsari_and_general_inquiry_stays(self):
        page = (PUBLIC / 'contact.html').read_text(encoding='utf-8')
        for path in ('seek', 'request'):
            self.assertIn(f'href="jamsilsari/{path}.html"', page)
        self.assertIn('data-inquiry-mvp-form', page)
        self.assertIn('value="consultation"', page)

    def test_redirect_is_not_a_sitemap_entry(self):
        page = (PUBLIC / 'listings.html').read_text(encoding='utf-8')
        self.assertIn('rel="canonical" href="https://lottes.co.kr/jamsilsari/"', page)
        self.assertNotIn('/listings.html</loc>', (PUBLIC / 'Sitemap.xml').read_text(encoding='utf-8'))


if __name__ == "__main__":
    unittest.main()
