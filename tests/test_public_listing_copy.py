import unittest
from pathlib import Path


PUBLIC = Path(__file__).resolve().parents[1] / 'public'


class PublicListingCopyTest(unittest.TestCase):
    def test_home_recent_heading_is_backed_only_by_confirmed_inventory(self):
        home = (PUBLIC / 'index.html').read_text(encoding='utf-8')
        script = (PUBLIC / 'js' / 'homeRecentHomes.mjs').read_text(encoding='utf-8')
        self.assertIn('잠실살이에서 최근 확인한 집', home)
        self.assertIn("tier !== 'ad_unconfirmed'", script)

    def test_public_explanations_do_not_call_unconfirmed_ads_confirmed(self):
        guide = (PUBLIC / 'jamsilsari' / 'guide.html').read_text(encoding='utf-8')
        terms = (PUBLIC / 'jamsilsari' / 'terms.html').read_text(encoding='utf-8')
        self.assertNotIn('확인을 마친 집만 올리고 있어요', guide)
        self.assertIn('재확인', guide)
        self.assertIn('올린 날', terms)
        self.assertIn('재확인', terms)


if __name__ == '__main__':
    unittest.main()