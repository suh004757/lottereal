import json
import statistics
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
                    if kind == 'jeonse':
                        count = sum(int(r[1]) == band and r[4] == 0 and r[5] == '신규' for r in slot['rents'])
                        self.assertEqual(stats['basisCount'], count)
                    self.assertEqual(stats['median'], median if count >= 3 else None)
                    self.assertTrue(stats['latest'])
            self.assertNotIn('wolse', c['trends'])
            for key, rows in [('sale', slot['trades']), ('jeonse', [r for r in slot['rents'] if r[4] == 0 and r[5] == '신규'])]:
                counts = {band: sum(int(r[1]) == band for r in rows) for band in {int(r[1]) for r in rows}}
                band = 84 if 84 in counts else max(counts, key=lambda n: (counts[n], n))
                self.assertEqual(c['trends'][key]['area'], band)
                for ym, median, count, latest in c['trends'][key]['monthly']:
                    sample = [r for r in rows if int(r[1]) == band and r[0][:7].replace('-', '') == ym]
                    self.assertEqual(count, len(sample))
                    self.assertEqual(median, int(statistics.median(r[3] for r in sample)) if count >= 3 else None)
                    self.assertEqual(latest, sample[0][:4] if 0 < count < 3 else None)
