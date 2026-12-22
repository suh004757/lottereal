import unittest


class SeoulFetcherTests(unittest.TestCase):
    def test_uses_the_official_https_endpoint(self):
        from scripts.platform_registry_job import make_seoul_fetcher

        captured = {}

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, size):
                return b'{"landBizInfo": {}}'

        def opener(request, timeout):
            captured['url'] = request.full_url
            return Response()

        make_seoul_fetcher(opener)('synthetic-key', 1, 1)
        self.assertTrue(captured['url'].startswith('https://openapi.seoul.go.kr:8088/'))


class RegistryJobTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.office = {
            'id': '00000000-0000-4000-8000-000000000001',
            'registration_no': 'SYN-001',
        }

    async def run_case(self, payload, *, key='synthetic-key', fetch_error=None):
        from scripts.platform_registry_job import run_job

        calls = []

        async def rpc(name, args):
            calls.append((name, args))
            if name == 'pf_registry_targets':
                return [self.office]

        def fetch_page(api_key, start, end):
            calls.append(('seoul_api', {'key': api_key, 'start': start, 'end': end}))
            if fetch_error:
                raise fetch_error
            return payload

        result = await run_job({'SEOUL_OPEN_DATA_KEY': key}, fetch_page, rpc)
        return result, calls

    async def test_normal_status_runs_the_existing_chain_and_records_once(self):
        payload = {'landBizInfo': {'list_total_count': 1, 'RESULT': {'CODE': 'INFO-000'}, 'row': [
            {'REST_BRKR_INFO': 'SYN-001', 'STTS_SE': '영업중'}
        ]}}
        result, calls = await self.run_case(payload)
        self.assertEqual(result, {'status': 'ok', 'written': 1, 'manual_review': 0})
        self.assertEqual([name for name, _ in calls], [
            'pf_registry_targets', 'seoul_api', 'admin_record_office_registry'
        ])
        self.assertEqual(calls[-1][1]['registry_status'], '영업')

    async def test_closed_status_records_closed_once(self):
        payload = {'landBizInfo': {'list_total_count': 1, 'RESULT': {'CODE': 'INFO-000'}, 'row': [
            {'REST_BRKR_INFO': 'SYN-001', 'STTS_SE': '폐업'}
        ]}}
        result, calls = await self.run_case(payload)
        self.assertEqual(result['written'], 1)
        self.assertEqual(calls[-1][1]['registry_status'], '폐업')

    async def test_request_error_fails_closed(self):
        result, calls = await self.run_case(None, fetch_error=OSError('synthetic failure'))
        self.assertEqual(result, {'status': 'api_error', 'written': 0, 'manual_review': 0})
        self.assertNotIn('admin_record_office_registry', [name for name, _ in calls])

    async def test_empty_response_fails_closed(self):
        payload = {'landBizInfo': {'list_total_count': 0, 'RESULT': {'CODE': 'INFO-200'}, 'row': []}}
        result, calls = await self.run_case(payload)
        self.assertEqual(result, {'status': 'empty_response', 'written': 0, 'manual_review': 0})
        self.assertNotIn('admin_record_office_registry', [name for name, _ in calls])

    async def test_missing_key_returns_success_without_io(self):
        from scripts.platform_registry_job import run_job

        def forbidden(*args, **kwargs):
            raise AssertionError('missing key must perform no API or database I/O')

        result = await run_job({}, forbidden, forbidden)
        self.assertEqual(result, {'status': 'missing_key', 'written': 0, 'manual_review': 0})


if __name__ == '__main__':
    unittest.main()
