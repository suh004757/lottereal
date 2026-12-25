import json
import unittest

from scripts import songpa_apt_prices as prices


class JamsilsariComplexTests(unittest.TestCase):
    def test_public_prices_match_apartment_page_summaries(self):
        data = json.loads(prices.DATA.read_text())
        config = json.loads(prices.CONFIG.read_text())
        exported = prices.build_site(data, config)[prices.JAMSILSARI]
        self.assertLessEqual(len(exported.encode()), 100_000)
        self.assertEqual(exported, prices.JAMSILSARI.read_text())
        complexes = json.loads(exported)['complexes']
        self.assertEqual({c['slug'] for c in complexes}, {c['slug'] for c in config['complexes']
                         if c['umd'] in {'잠실동', '신천동', '송파동'}})
        for c in complexes:
            slot = data['complexes'][c['slug']]
            sales = {b['band']: b for b in prices.summarize(slot['trades'], data['months'])['bands']}
            rents = prices.summarize_rents(slot.get('rents', []))['by_band']
            for area in c['areas']:
                band = area['area']
                for kind in ('sale', 'jeonse', 'wolse'):
                    if kind not in area:
                        continue
                    stats = area[kind]
                    if kind == 'sale':
                        count, median = sales[band]['count'], sales[band]['median']
                    else:
                        b = rents[band]
                        count = b[f'{kind}_count']
                        median = b['jeonse_median'] if kind == 'jeonse' else [b['wolse_deposit'], b['wolse_monthly']]
                    self.assertEqual(stats['count'], count)
                    self.assertEqual(stats['median'], median if count >= 3 else None)
                    self.assertTrue(stats['latest'])
