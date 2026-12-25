import io
import json
import secrets
import stat
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs
from uuid import uuid4

from scripts import platform_kakao_connect as worker


def record():
    return {'refresh_token': secrets.token_hex(32), 'obtained_at': 100, 'expires_in': 500}


def job(label, action='connect'):
    return {'label': label, 'action': action, 'generation': str(uuid4()),
            'code': secrets.token_hex(24) if action == 'connect' else None}


class Response(io.BytesIO):
    status = 200


class ConnectTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.store = worker.RecipientStore(Path(scratch.name) / 'private')

    def test_store_shares_lock_and_preserves_parallel_updates(self):
        values = {f'rec_{i}': record() for i in range(24)}
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda pair: self.store.update(*pair), values.items()))
        self.assertEqual(self.store._read(), values)
        self.assertEqual(stat.S_IMODE(self.store.directory.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.store.file.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE((self.store.directory / 'recipients.json.lock').stat().st_mode), 0o600)
        self.store.update('rec_3')
        del values['rec_3']
        self.assertEqual(self.store._read(), values)

    def test_no_overwrite_on_corrupt_file(self):
        self.store.update('first', record())
        self.store.file.write_text('invalid')
        with self.assertRaises(ValueError):
            self.store.update('second', record())
        self.assertEqual(self.store.file.read_text(), 'invalid')

    def test_success_failure_stale_and_remove_do_not_block_other_people(self):
        for label in ('remove_me', 'kept'):
            self.store.update(label, record())
        api = Mock()
        rows = iter([job('failed'), job('stale'), job('remove_me', 'remove'), job('connected'), None])
        outcomes = iter([True, False, True, True])
        api.rpc.side_effect = lambda name, **args: next(rows if name == 'alert_next' else outcomes)
        api.exchange.side_effect = [(secrets.token_hex(16), record()) for _ in range(3)]
        api.send_test.side_effect = [RuntimeError('sensitive details'), None, None]
        warnings = []
        self.assertEqual(worker.process(api, self.store, warn=warnings.append), 1)
        self.assertEqual(set(self.store._read()), {'kept', 'connected'})
        self.assertEqual(api.send_test.call_count, 3)
        acknowledged = [item.kwargs['p_success'] for item in api.rpc.call_args_list if item.args == ('alert_finish',)]
        self.assertEqual(acknowledged, [False, True, True, True])
        self.assertEqual(warnings, ['Kakao connection or removal failed.'])

    def test_exchange_scope_refresh_lifetime_redirect_and_self_message(self):
        code, key, secret, access = (secrets.token_hex(16) for _ in range(4))
        refresh = record()['refresh_token']
        response = {'access_token': access, 'refresh_token': refresh, 'scope': 'account_email talk_message',
                    'expires_in': 100, 'refresh_token_expires_in': 500}
        opener = Mock(side_effect=[Response(json.dumps(x).encode()) for x in (response, {'result_code': 0},
                                                                                 {**response, 'scope': 'not_talk_message'})])
        api = worker.Api({'SUPABASE_URL': 'https://db.example.test', 'SUPABASE_SERVICE_ROLE_KEY': key,
                          'LOTTEREAL_KAKAO_REST_API_KEY': key, 'LOTTEREAL_KAKAO_CLIENT_SECRET': secret}, opener=opener)
        with patch.object(worker.time, 'time', return_value=100):
            actual_access, actual = api.exchange(code)
        self.assertEqual(actual_access, access)
        self.assertEqual(actual, {'refresh_token': refresh, 'obtained_at': 100, 'expires_in': 500})
        request = opener.call_args.args[0]
        self.assertEqual(request.full_url, 'https://kauth.kakao.com/oauth/token')
        args = parse_qs(request.data.decode())
        self.assertEqual(args['redirect_uri'], ['https://lottes.co.kr/admin/alert-connect.html'])
        self.assertEqual(args['code'], [code])
        api.send_test(actual_access)
        request = opener.call_args.args[0]
        self.assertEqual(request.full_url, 'https://kapi.kakao.com/v2/api/talk/memo/default/send')
        self.assertEqual(request.get_header('Authorization'), f'Bearer {access}')
        with self.assertRaises(worker.ConnectionError):
            api.exchange(code)

    @patch.object(worker, 'load_env', side_effect=AssertionError('unexpected env reads'))
    @patch('builtins.print')
    def test_no_io_in_dry_run(self, output, env):
        self.assertEqual(worker.main([]), 0)
        self.assertEqual(worker.main(['--cleanup-only']), 0)
        env.assert_not_called()
        self.assertEqual(output.call_count, 2)
