import re
import unittest
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / 'public'


class PricePageActionTests(unittest.TestCase):
    def bar(self, path):
        html = path.read_text(encoding='utf-8')
        return re.findall(r'<a href="([^"]+)">.*?<strong>([^<]+)</strong>',
                          html.split('<div class="lr-mobile-actionbar"', 1)[1].split('</div>', 1)[0])

    def test_phone_bar_leads_to_a_request_for_the_same_place(self):
        pages = [*(PUBLIC / 'apartments').glob('*.html'), *(PUBLIC / 'villas').glob('*.html'),
                 PUBLIC / 'songpa-apartment-prices.html', PUBLIC / 'songpa-villa-prices.html']
        self.assertGreater(len(pages), 40)
        for page in pages:
            with self.subTest(page=page.name):
                links = self.bar(page)
                self.assertEqual([label for _, label in links], ['집 구하기', '집 내놓기', '매물보기', '전화상담'])
                seek = links[0][0]
                self.assertIn('jamsilsari/seek.html?', seek)
                if page.parent.name == 'apartments':
                    self.assertIn(f'complex={page.stem}&amp;from=apt', seek)
                    self.assertIn(f'request.html?complex={page.stem}', links[1][0])
                if page.parent.name == 'villas':
                    self.assertIn('&amp;place=', seek)

    def test_short_stay_fallback_never_states_an_old_date(self):
        for name in ('songpa-short-term-rental', 'songpa-short-term-rental-en', 'songpa-short-term-rental-ja',
                     'short-term-rentals-en', 'short-term-rentals-ja'):
            html = (PUBLIC / f'{name}.html').read_text(encoding='utf-8')
            for text in re.findall(r'data-shortstay-availability="[^"]*"[^>]*>([^<]+)<', html):
                self.assertNotRegex(text, r'\d', name)


if __name__ == '__main__':
    unittest.main()
