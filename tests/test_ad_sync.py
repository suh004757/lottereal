import contextlib
from hashlib import sha256
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import ad_sync


ADDRESS = '잠실동 9999-1'
OLD = '90000001'
NEW = '90000002'
ROOM = '5678'


def input_ad(**overrides):
    return {'ref': OLD, 'address': ADDRESS, 'building_dong': '101동', 'unit': ROOM + '호',
            'transaction_type': '월세', 'deposit': 5000, 'rent': 100, 'fee': 100000,
            'move_in': '즉시', 'registered_on': '2026-12-26', 'expires_on': '2027-01-15', **overrides}


def db_row(**overrides):
    return {'id': 'item1', 'address': ADDRESS, 'building_dong': '101동', 'unit': ROOM,
            'current_ref': OLD, 'refs': [OLD], 'transaction_type': '월세', 'active': True, 'eligible': True,
            'registered_on': '2026-12-01', 'expires_on': '2026-12-31', 'register': [],
            'site': {'deposit': 5000, 'rent': 100, 'fee': 100000, 'move_in': '즉시'}, **overrides}


def batch(ads, **overrides):
    return {'source': '직방', 'observed_at': '2026-12-29T10:00:00+09:00', 'scope': 'all_active',
            'declared_total': len(ads), 'ads': ads, **overrides}


def plan(ads, rows=(), **overrides):
    raw = batch(ads, **overrides)
    return ad_sync.make_plan(raw, {'version': 'test', 'rows': list(rows)}, '0' * 64)


class AdSyncTests(unittest.TestCase):
    def first(self, ad, row=None):
        return plan([ad], [row or db_row()])['items'][0]

    def test_same_and_unknown_terms(self):
        item = self.first(input_ad(fee=None, rent=None, move_in=None, deposit=None, registered_on='확인 전'))
        self.assertEqual(item['kinds'], ['same'])
        self.assertEqual(item['changes'], {})

    def test_term_changes_and_no_fabrication(self):
        item = self.first(input_ad(deposit=5500, rent=120, fee=133345, move_in='2027-01-03'))
        self.assertEqual(item['kinds'], ['changed'])
        self.assertEqual(item['changes'], {'deposit': {'before': 5000, 'after': 5500}, 'rent': {'before': 100, 'after': 120},
                                          'fee': {'before': 100000, 'after': 133345}, 'move_in': {'before': '즉시', 'after': '2027-01-03'}})
        tx = '매매'
        self.assertEqual(self.first(input_ad(transaction_type=tx, price=90000), db_row(transaction_type=tx, site={'price': 80000}))['changes']['price']['after'], 90000)
        self.assertEqual(self.first(input_ad(fee=12.5))['kinds'], ['conflict'])

    def test_renewal_and_price_together(self):
        item = self.first(input_ad(ref=NEW, rent=101))
        self.assertEqual(item['kinds'], ['renewed', 'changed'])
        self.assertEqual(item['renewal']['before']['ref'], OLD)
        self.assertEqual(item['renewal']['after'], {'ref': NEW, 'registered_on': '2026-12-26', 'expires_on': '2027-01-15'})
        self.assertEqual(self.first(input_ad(ref=NEW, registered_on=None))['kinds'], ['conflict'])

    def test_different_unit_and_building_at_same_parcel(self):
        for edits in ({'unit': '5679호'}, {'building_dong': '102동'}):
            with self.subTest(edits=edits):
                self.assertEqual(self.first(input_ad(**edits))['kinds'], ['conflict'])
                self.assertEqual(self.first(input_ad(ref=NEW, **edits))['kinds'], ['new'])

    def test_same_ref_unknown_room_on_either_side(self):
        for seen, saved in [(None, ROOM), (ROOM, None), (None, None)]:
            with self.subTest(seen=seen, saved=saved):
                self.assertEqual(self.first(input_ad(unit=seen), db_row(unit=saved))['kinds'], ['same'])
                self.assertEqual(self.first(input_ad(unit=seen, rent=110), db_row(unit=saved))['kinds'], ['changed'])

    def test_single_building_and_missing_building(self):
        self.assertEqual(self.first(input_ad(ref=NEW, building_dong=None), db_row(building_dong=None))['kinds'], ['renewed'])
        self.assertEqual(self.first(input_ad(building_dong=None), db_row(building_dong=None))['kinds'], ['same'])
        for ref in (OLD, NEW):
            for seen, saved in [(None, '101동'), ('101동', None)]:
                with self.subTest(ref=ref, seen=seen, saved=saved):
                    if ref == OLD and saved is None:
                        item = self.first(input_ad(ref=ref, building_dong=seen), db_row(building_dong=saved))
                        self.assertEqual((item['kinds'], item['learn'], item['building_dong']), (['same'], ['building_dong'], '***'))
                        continue
                    self.assertEqual(self.first(input_ad(ref=ref, building_dong=seen), db_row(building_dong=saved))['reason'], '건물 동 확인 필요')

    def test_learn_only_blanks_on_current_number(self):
        row = db_row(unit=None, building_dong=None)
        item = self.first(input_ad(rent=110), row)
        self.assertEqual((item['kinds'], item['learn'], item['unit'], item['building_dong']),
                         (['changed'], ['unit', 'building_dong'], '***', '***'))
        self.assertNotIn('learn', self.first(input_ad(), db_row(unit='확인이 필요한 직원 메모')))
        self.assertNotIn('learn', self.first(input_ad(ref=NEW), row))
        self.assertNotIn('learn', self.first(input_ad(address='잠실동 9999-2'), row))

    def test_move_in_equivalence_and_raw_before(self):
        for stored, seen in [('2027년 1월 29일 이후', '2027-01-29'), ('2027년 1월 29일', '2027년 1월 29일 이후'),
                             ('즉시입주가능', '즉시 입주 가능'), ('즉시', '즉시입주가능')]:
            with self.subTest(stored=stored, seen=seen):
                self.assertEqual(self.first(input_ad(move_in=seen), db_row(site={**db_row()['site'], 'move_in': stored}))['kinds'], ['same'])
        row = db_row(site={'move_in': '2027년 1월 29일 이후', 'fee': '확인 전'})
        item = self.first(input_ad(move_in='즉시 입주 가능', fee=150000, deposit=None, rent=None), row)
        self.assertEqual(item['changes'], {'move_in': {'before': '2027년 1월 29일 이후', 'after': '즉시입주'},
                                          'fee': {'before': '확인 전', 'after': 150000}})
        for bad in ('2027년 2월 29일 이후', '추후 연락'):
            self.assertEqual(self.first(input_ad(move_in=bad))['reason'], ad_sync.REASONS['terms'])

    def test_new_ref_without_unit(self):
        self.assertEqual(self.first(input_ad(ref=NEW, unit=None, building_dong='102동'))['kinds'], ['conflict'])
        item = self.first(input_ad(ref=NEW, unit=None, address='잠실동 9999-2'))
        self.assertEqual(item['kinds'], ['new'])
        self.assertEqual(item['reason'], '호수 미확인')
        self.assertIsNone(item['unit'])
        self.assertEqual(self.first(input_ad(ref=NEW), db_row(unit=None))['kinds'], ['conflict'])

    def test_missing_count_and_partial_scope(self):
        self.assertEqual(plan([], [db_row()])['items'][0]['kinds'], ['missing'])
        for overrides in ({'declared_total': 1}, {'scope': 'partial'}):
            result = plan([], [db_row()], **overrides)
            self.assertEqual(result['items'], [])
            self.assertIsNotNone(result['missing_suppressed'])
        dup = plan([input_ad(), input_ad()], [db_row()])
        self.assertIsNotNone(dup['missing_suppressed'])
        self.assertTrue(all(it['kinds'] == ['conflict'] for it in dup['items']))

    def test_multiple_candidates_and_current_ref_priority(self):
        ambiguous = plan([input_ad(ref=NEW)], [db_row(), db_row(id='item2', current_ref='90000003', refs=['90000003'])])
        self.assertEqual(ambiguous['counts'], {'conflict': 1})
        two_ads = plan([input_ad(), input_ad(ref=NEW)], [db_row()])
        self.assertEqual(two_ads['counts'], {'same': 1, 'conflict': 1})
        own_listing = db_row(active=True, eligible=False, refs=[], building_dong=None, unit=None)
        self.assertEqual(self.first(input_ad(ref=NEW), own_listing)['kinds'], ['conflict'])

    def test_transaction_historical_and_address_conflicts(self):
        for kind, ad, row in [
            ('transaction', input_ad(transaction_type='전세'), db_row()),
            ('transaction', input_ad(ref=NEW, transaction_type='전세'), db_row()),
            ('address', input_ad(address='잠실동 산9999-1'), db_row()),
            ('address', input_ad(address='잠실동 9999-2'), db_row()),
            ('historical', input_ad(), db_row(current_ref=NEW, refs=[OLD, NEW])),
            ('ineligible', input_ad(), db_row(eligible=False)),
        ]:
            with self.subTest(kind=kind):
                item = self.first(ad, row)
                self.assertEqual((item['kinds'], item['reason']), (['conflict'], ad_sync.REASONS[kind]))
        self.assertEqual(self.first(input_ad(address='서울 송파구 잠실동 산 0999 - 01'),
                                    db_row(address='잠실동 산999-1 101동'))['kinds'], ['same'])

    def test_register_diff_and_floor_band(self):
        row = db_row(register=list(ad_sync.REGISTER), site={'area': 59, 'floor': 41, 'floor_band': '중층',
                     'total_floors': 50, 'approved_on': '2020-01-01', 'parking': 10, 'rent': 100})
        item = self.first(input_ad(area=61, floor=17, total_floors=49, approved_on='2021-01-02', parking=9, rent=110), row)
        self.assertEqual(item['register_diff'], {'area': {'ad': 61, 'site': 59}, 'floor': {'ad': 17, 'site': '중층'},
                         'total_floors': {'ad': 49, 'site': 50}, 'approved_on': {'ad': '2021-01-02', 'site': '2020-01-01'},
                         'parking': {'ad': 9, 'site': 10}})
        self.assertNotIn('41', json.dumps(item))
        self.assertTrue(set(item['changes']).isdisjoint(ad_sync.REGISTER))

    def test_cli_new_preview_hash_and_private_fields(self):
        requests = []

        def request(method, rpc, env, payload):
            requests.append((method, rpc, payload))
            return (200, {'version': 'synthetic', 'rows': []}) if rpc.endswith('snapshot') else (200, {'items': []})

        with tempfile.TemporaryDirectory() as temp, contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            root = Path(temp)
            original, out = root / 'ads.json', root / 'plan.json'
            content = json.dumps(batch([input_ad(name='이름표시금지', phone='전화표시금지',
                title='제목원문표시금지', notes='비밀메모표시금지')]), ensure_ascii=False).encode()
            original.write_bytes(content)
            opts = ['--env-file', str(root / 'unused.env')]
            self.assertEqual(ad_sync.main(opts + ['plan', '--input', str(original), '--out', str(out)], request=request), 0)
            data = out.read_text()
            self.assertEqual(json.loads(data)['input_sha256'], sha256(content).hexdigest())
            self.assertEqual(out.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(ROOM, data)
            self.assertNotIn('표시금지', data)
            self.assertEqual(requests[0][2]['p_units'], None)
            args = opts + ['apply', '--plan', str(out), '--only', 'new', '--input', str(original)]
            self.assertEqual(ad_sync.main(args, request=request), 0)
            self.assertFalse(requests[-1][2]['p_commit'])
            self.assertEqual(requests[-1][2]['p_plan']['private_units'], {OLD: ROOM})
            self.assertEqual(out.read_text(), data)
            original.write_bytes(content + b'\n')
            before = len(requests)
            self.assertEqual(ad_sync.main(args + ['--commit'], request=request), 2)
            self.assertEqual(len(requests), before)


if __name__ == '__main__':
    unittest.main()
