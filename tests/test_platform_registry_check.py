import unittest
from scripts.platform_registry_check import compare_registry


class RegistryCheckTests(unittest.TestCase):
    def setUp(self):
        self.offices = [{'id': '00000000-0000-4000-8000-000000000001', 'registration_no': 'SYN-001'}]

    def compare(self, rows):
        return compare_registry(self.offices, {'RESULT': {'CODE': 'INFO-000'}, 'row': rows}, today='2027-01-15')

    def row(self, status, **extra):
        return {'중개업등록번호': 'SYN-001', '상태구분': status, **extra}

    def test_known_states(self):
        for status, expected in [('영업중', '영업'), ('휴업', '휴업'), ('폐업', '폐업')]:
            with self.subTest(status=status):
                result = self.compare([self.row(status)])
                self.assertEqual(result['updates'], [{'office_id': self.offices[0]['id'], 'registry_status': expected, 'source': 'seoul_api', 'sanction_type': None, 'sanction_from': None, 'sanction_to': None}])
                self.assertEqual(result['manual_review'], [])

    def test_suspension(self):
        result = self.compare([self.row('업무정지', **{'행정처분 시작일': '2027-01-01', '행정처분 종료일': '2027-01-31'})])
        self.assertEqual(result['updates'][0], {'office_id': self.offices[0]['id'], 'registry_status': '영업', 'source': 'seoul_api', 'sanction_type': '업무정지', 'sanction_from': '2027-01-01', 'sanction_to': '2027-01-31'})

    def assert_manual(self, result):
        self.assertEqual(result['updates'], [])
        self.assertEqual(len(result['manual_review']), 1)
        self.assertEqual(result['manual_review'][0]['office_id'], self.offices[0]['id'])

    def test_unknown_states(self):
        for state in ['이전', '미확인', '', None, '등록취소']:
            with self.subTest(state=state):
                self.assert_manual(self.compare([self.row(state)]))

    def test_missing_or_invalid_sanction_dates(self):
        for start, end in [('', '2027-01-31'), ('2027-01-01', None), ('2027-02-30', '2027-03-01'), ('2027-02-01', '2027-01-01')]:
            with self.subTest(start=start, end=end):
                self.assert_manual(self.compare([self.row('업무정지', **{'행정처분 시작일': start, '행정처분 종료일': end})]))

    def test_suspension_outside_its_dates(self):
        for start, end in [('2026-12-01', '2027-01-14'), ('2027-01-16', '2027-01-31')]:
            with self.subTest(start=start, end=end):
                self.assert_manual(self.compare([self.row('업무정지', **{'행정처분 시작일': start, '행정처분 종료일': end})]))

    def test_unclassified_sanction(self):
        self.assert_manual(self.compare([self.row('영업중', **{'행정처분 시작일': '2027-01-01'})]))

    def test_exact_match_only(self):
        self.assert_manual(self.compare([{'중개업등록번호': ' SYN-001', '상태구분': '폐업'}]))

    def test_duplicate_matches(self):
        self.assert_manual(self.compare([self.row('영업중'), self.row('폐업')]))

    def test_empty_response(self):
        self.assert_manual(self.compare([]))
        self.assert_manual(compare_registry(self.offices, {}))

    def test_api_error_never_updates(self):
        for code in ['ERROR-500', 'INFO-200']:
            self.assert_manual(compare_registry(self.offices, {'RESULT': {'CODE': code}, 'row': [self.row('폐업')]}))

    def test_nested_synthetic_service(self):
        result = compare_registry(self.offices, {'synthetic_service': {'RESULT': {'CODE': 'INFO-000'}, 'row': [self.row('영업중')]}})
        self.assertEqual(len(result['updates']), 1)

    def test_incomplete_page(self):
        self.assert_manual(compare_registry(self.offices, {'RESULT': {'CODE': 'INFO-000'}, 'list_total_count': 2, 'row': [self.row('영업중')]}))


class RegistryRunnerTests(unittest.IsolatedAsyncioTestCase):
    async def test_rpc_order_dry_run_and_explicit_write(self):
        from scripts.platform_registry_check import run_registry
        calls = []
        office = {'id': '00000000-0000-4000-8000-000000000001', 'registration_no': 'SYN-001'}
        async def rpc(name, args):
            calls.append((name, args))
            if name == 'pf_registry_targets':
                return [office]
        good = {'RESULT': {'CODE': 'INFO-000'}, 'row': [{'중개업등록번호': 'SYN-001', '상태구분': '폐업'}]}
        result = await run_registry(rpc, good)
        self.assertEqual(result['written'], 0)
        self.assertEqual([name for name, _ in calls], ['pf_registry_targets'])
        for bad in ({}, {'RESULT': {'CODE': 'INFO-000'}, 'row': []}):
            calls.clear()
            self.assertEqual((await run_registry(rpc, bad, apply=True))['written'], 0)
            self.assertEqual([name for name, _ in calls], ['pf_registry_targets'])
        calls.clear()
        self.assertEqual((await run_registry(rpc, good, apply=True))['written'], 1)
        self.assertEqual([name for name, _ in calls], ['pf_registry_targets', 'admin_record_office_registry'])
        self.assertEqual(calls[1][1]['registry_status'], '폐업')


if __name__ == '__main__':
    unittest.main()
