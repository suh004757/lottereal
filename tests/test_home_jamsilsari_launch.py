import re
import unittest
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / 'public'


class HomeJamsilsariLaunchTest(unittest.TestCase):
    def test_launch_section_follows_the_hero_and_every_link_opens_a_real_page(self):
        home = (PUBLIC / 'index.html').read_text(encoding='utf-8')
        start = home.index('id="jamsilsari"')
        self.assertLess(home.index('id="hero"'), start)
        self.assertLess(start, home.index('id="inquiry-receipts"'))
        section = home[start:home.index('</section>', start)]
        self.assertIn('잠실살이에서 최근 확인한 집', section)
        links = re.findall(r'href="([^"]+)"', section)
        for wanted in ('jamsilsari/#listings', 'jamsilsari/seek.html', 'jamsilsari/request.html'):
            self.assertIn(wanted, links)
        for href in links:
            path, _, anchor = href.partition('#')
            page = PUBLIC / path / 'index.html' if path.endswith('/') else PUBLIC / path
            self.assertTrue(page.is_file(), href)
            if anchor:
                self.assertIn(f'id="{anchor}"', page.read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
