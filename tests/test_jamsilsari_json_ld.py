import json
import re
import unittest
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / 'public' / 'jamsilsari'


class JamsilsariJsonLdTest(unittest.TestCase):
    def test_facts_are_visible_and_url_is_canonical(self):
        for name, kind in [('index', 'WebSite'), ('guide', 'WebPage'), ('building', 'WebPage')]:
            with self.subTest(name=name):
                html = (PUBLIC / f'{name}.html').read_text(encoding='utf-8')
                block, = re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
                data = json.loads(block)
                self.assertEqual(data['@type'], kind)
                self.assertEqual(set(data), {'@context', '@type', 'name', 'url', 'inLanguage', 'description'} | ({'isPartOf'} if kind == 'WebPage' else set()))
                self.assertIn(f'<link rel="canonical" href="{data["url"]}">', html)
                body = html.split('<body', 1)[1]
                self.assertIn(data['name'], body)
                self.assertIn(data['description'], body)
                self.assertIn('script-src-attr \'none\'', html)

    def test_homepage_describes_lotte_inventory_without_claiming_every_listing_was_confirmed(self):
        html = (PUBLIC / 'index.html').read_text(encoding='utf-8')
        block, = re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
        data = json.loads(block)
        expected = '롯데부동산의 매물을 단지별 실거래가와 함께 봅니다.'
        self.assertEqual(data['description'], expected)
        self.assertIn(f'<p>{expected}</p>', html)
        self.assertNotIn('롯데부동산이 확인한 매물을', html)
