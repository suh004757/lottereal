import io
import json
import sys
import unittest
from contextlib import redirect_stderr
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_platform_request_kakao_many import FakeNetwork, NOW, Response, record, stamp, watch, write_private_json
import platform_web_push


class PhoneNetwork(FakeNetwork):
    def __init__(self):
        super().__init__()
        self.claimed = False
        self.phone_enabled = True
        self.phone_status = 201
        self.notifications = []
        self.results = []

    def __call__(self, request, *, timeout):
        name = request.full_url.rsplit('/', 1)[-1]
        if name == 'pf_phone_ready':
            return Response(self.phone_enabled)
        if name == 'pf_phone_claim':
            self.claimed, already = True, self.claimed
            return Response([] if already else [{
                'id': '00000000-0000-0000-0000-000000000001', 'label': 'owner',
                'endpoint': 'https://fcm.googleapis.com/test', 'p256dh': 'fake', 'auth': 'fake',
                'counts': {'listing_request': 1, 'seek_request': 2}, 'test_due': False,
            }])
        if name == 'pf_phone_result':
            self.results.append(json.loads(request.data)['p_status'])
            return Response(None)
        return super().__call__(request, timeout=timeout)

    def send(self, subscription, payload):
        self.notifications.append(payload)
        if self.phone_status == 503:
            raise OSError('synthetic failure')
        return self.phone_status


class PhoneWatchTests(unittest.TestCase):
    def setup_case(self, root, net):
        state, roster, env = (root / name for name in ('state.json', 'roster.json', 'fixture.env'))
        net.events = [(NOW - 1, 'listing')]
        write_private_json(roster, {'owner': record('owner')})
        values = {'SUPABASE_URL': 'https://example.test', 'SUPABASE_SECRET_KEY': 'fixture',
                  'LOTTEREAL_KAKAO_REST_API_KEY': 'fixture', 'LOTTEREAL_KAKAO_CLIENT_SECRET': 'fixture'}
        env.write_text('')

        def run():
            with redirect_stderr(io.StringIO()):
                return watch.process(values, state, roster, env, send=True, now=net.now,
                                     opener=net, phone_loader=lambda: net)
        return state, run

    def test_delivery_channels_and_cursors_are_independent(self):
        for kakao_ok in (True, False):
            for phone_ok in (True, False):
                with self.subTest(kakao_ok=kakao_ok, phone_ok=phone_ok), TemporaryDirectory() as base:
                    net = PhoneNetwork()
                    net.phone_status = 201 if phone_ok else 503
                    if not kakao_ok:
                        net.fail_send.add('owner')
                    state, run = self.setup_case(Path(base), net)
                    self.assertEqual(run(), 0 if kakao_ok else 1)
                    cursor = json.loads(state.read_text())['recipients']['owner']['cursor']
                    self.assertEqual(cursor == stamp(NOW), kakao_ok)
                    self.assertEqual(net.notifications, [{
                        'title': '새 관리자 알림 3건', 'route': 'requests',
                        'body': '카카오톡 나와의 채팅에서 내용을 확인하세요' if kakao_ok else '관리자 화면에서 확인하세요',
                    }])
                    net.now += 60
                    run()
                    self.assertEqual(len(net.notifications), 1)
                    self.assertEqual(len(net.messages), 1 if kakao_ok else 2)

    def test_gone_phone_is_reported_to_service(self):
        with TemporaryDirectory() as base:
            net = PhoneNetwork()
            net.phone_status = 410
            _, run = self.setup_case(Path(base), net)
            self.assertEqual(run(), 0)
            self.assertEqual(net.results, [410])

    def test_missing_key_is_off_even_without_the_crypto_package(self):
        with TemporaryDirectory() as base, patch.object(platform_web_push, 'ec', None):
            config = Path(base) / 'alertConfig.mjs'
            config.write_text("VAPID_PUBLIC_KEY: 'B" + 'A' * 86 + "'")
            env = {platform_web_push.PRIVATE_KEY_ENV: str(Path(base) / 'absent.pem')}
            self.assertIsNone(platform_web_push.load_sender(env=env, config_path=config))

    def test_phone_disabled_or_migration_missing_keeps_kakao(self):
        class Missing(PhoneNetwork):
            def __call__(self, request, *, timeout):
                if request.full_url.endswith('/pf_phone_ready'):
                    raise HTTPError(request.full_url, 404, 'missing RPC', {}, Response({'code': 'PGRST202'}))
                return super().__call__(request, timeout=timeout)
        for net in (PhoneNetwork(), Missing()):
            with TemporaryDirectory() as base:
                net.phone_enabled = False
                _, run = self.setup_case(Path(base), net)
                self.assertEqual(run(), 0)
                self.assertEqual(len(net.messages), 1)
                self.assertFalse(net.claimed)
