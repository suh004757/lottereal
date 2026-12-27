from __future__ import annotations

import base64
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from urllib.error import HTTPError

try:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
except ModuleNotFoundError:
    hashes = ec = encode_dss_signature = None

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
if ec is not None:
    import platform_web_push as web_push  # noqa: E402
else:
    web_push = None


def b64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value.replace(' ', '') + '===')


def b64s(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b'=').decode()


class Response:
    def __init__(self, status=201, body=b''):
        self.status = status
        self.body = body
        self.read_sizes = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self, size=-1):
        self.read_sizes.append(size)
        return self.body[:size]


@unittest.skipUnless(web_push is not None, 'cryptography is required for Web Push tests')
class WebPushTests(unittest.TestCase):
    def test_rfc8291_appendix_a_official_vector(self):
        receiver = b64(
            'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
        )
        sender_number = int.from_bytes(b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), 'big')
        sender = ec.derive_private_key(sender_number, ec.SECP256R1())
        result = web_push.encrypt_payload(
            b'When I grow up, I want to be a watermelon', receiver,
            b64('BTBZMqHH6r4Tts7J_aSIgg'), sender_private=sender,
            salt=b64('DGv6ra1nlYgDCS1FRnbzlw'),
        )
        expected = b64(
            'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml'
            'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT'
            'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
        )
        self.assertEqual(result, expected)

    def test_sender_builds_valid_vapid_request_and_fixed_delivery_headers(self):
        vapid = ec.generate_private_key(ec.SECP256R1())
        receiver = ec.generate_private_key(ec.SECP256R1())
        response = Response(201, b'ok')
        calls = []

        def opener(request, timeout):
            calls.append((request, timeout))
            return response

        sender = web_push.Sender(vapid, 'mailto:alerts@example.com', opener=opener, clock=lambda: 1_700_000_000)
        status = sender.send({
            'endpoint': 'https://fcm.googleapis.com/wp/opaque?x=1',
            'p256dh': b64s(web_push._public_bytes(receiver.public_key())),
            'auth': b64s(b'0123456789abcdef'),
        }, {'title': '새 문의', 'body': '확인해 주세요', 'route': 'inquiries'})
        self.assertEqual(status, 201)
        request, timeout = calls[0]
        self.assertEqual(timeout, 12)
        self.assertEqual(request.get_header('Ttl'), '3600')
        self.assertEqual(request.get_header('Urgency'), 'high')
        self.assertEqual(request.get_header('Content-encoding'), 'aes128gcm')
        self.assertEqual(response.read_sizes, [4097])
        authorization = request.get_header('Authorization')
        self.assertTrue(authorization.startswith('vapid t='))
        token = authorization.split('t=', 1)[1].split(', k=', 1)[0]
        public = authorization.rsplit(', k=', 1)[1]
        self.assertEqual(public, sender.public_key)
        header, claims, signature = token.split('.')
        self.assertEqual(json.loads(b64(header)), {'typ': 'JWT', 'alg': 'ES256'})
        self.assertEqual(json.loads(b64(claims)), {
            'aud': 'https://fcm.googleapis.com', 'exp': 1_700_043_200, 'sub': 'mailto:alerts@example.com',
        })
        raw_signature = b64(signature)
        der = encode_dss_signature(int.from_bytes(raw_signature[:32], 'big'), int.from_bytes(raw_signature[32:], 'big'))
        vapid.public_key().verify(der, f'{header}.{claims}'.encode(), ec.ECDSA(hashes.SHA256()))

    def test_endpoint_allowlist_is_exact_and_https(self):
        allowed = [
            'https://fcm.googleapis.com/a',
            'https://updates.push.services.mozilla.com/wpush/v2/x',
            'https://web.push.apple.com/Q',
            'https://wns2.notify.windows.com/?token=x',
        ]
        for endpoint in allowed:
            with self.subTest(endpoint=endpoint):
                self.assertEqual(web_push._allowed_endpoint(endpoint)[0], endpoint)
        denied = [
            'http://fcm.googleapis.com/a', 'https://evil.fcm.googleapis.com/a',
            'https://fcm.googleapis.com.evil.test/a', 'https://push.apple.com/a',
            'https://notify.windows.com/a', 'https://evilpush.apple.com/a',
            'https://user@fcm.googleapis.com/a', 'https://fcm.googleapis.com:444/a',
            'https://fcm.googleapis.com/a#fragment',
        ]
        for endpoint in denied:
            with self.subTest(endpoint=endpoint), self.assertRaises(web_push.WebPushError):
                web_push._allowed_endpoint(endpoint)

    def test_gone_statuses_return_and_other_network_details_are_withheld(self):
        key = ec.generate_private_key(ec.SECP256R1())
        receiver = ec.generate_private_key(ec.SECP256R1())
        subscription = {
            'endpoint': 'https://fcm.googleapis.com/private-token',
            'p256dh': b64s(web_push._public_bytes(receiver.public_key())),
            'auth': b64s(b'0123456789abcdef'),
        }
        payload = {'title': 't', 'body': 'b', 'route': 'members'}
        for code in (404, 410):
            error = HTTPError(subscription['endpoint'], code, 'contains-private-token', {}, io.BytesIO(b'x' * 9000))
            sender = web_push.Sender(key, 'https://example.com', opener=lambda request, timeout, error=error: (_ for _ in ()).throw(error))
            self.assertEqual(sender.send(subscription, payload), code)
        error = HTTPError(subscription['endpoint'], 500, 'contains-private-token', {}, io.BytesIO(b'x'))
        sender = web_push.Sender(key, 'https://example.com', opener=lambda request, timeout: (_ for _ in ()).throw(error))
        with self.assertRaisesRegex(web_push.WebPushError, '^Web Push request rejected$') as caught:
            sender.send(subscription, payload)
        self.assertNotIn('private-token', str(caught.exception))

    def test_default_opener_denies_redirects(self):
        sender = web_push.Sender(ec.generate_private_key(ec.SECP256R1()), 'https://example.com')
        handlers = sender._open.__self__.handlers
        redirect = next(item for item in handlers if isinstance(item, web_push.NoRedirects))
        self.assertIsNone(redirect.redirect_request(None, None, 302, '', {}, 'https://example.com'))

    def test_load_sender_requires_matching_nonempty_frontend_key(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            key_path = directory / 'vapid.pem'
            public = web_push.generate_key(key_path)
            config = directory / 'alertConfig.mjs'
            env = {web_push.PRIVATE_KEY_ENV: str(key_path)}
            config.write_text("export const ALERT_CONFIG = { VAPID_PUBLIC_KEY: '' };\n", encoding='utf-8')
            self.assertIsNone(web_push.load_sender(env=env, config_path=config))
            config.write_text(f"export const ALERT_CONFIG = {{ VAPID_PUBLIC_KEY: '{public}' }};\n", encoding='utf-8')
            sender = web_push.load_sender(env=env, config_path=config)
            self.assertEqual(sender.public_key, public)
            config.write_text("export const ALERT_CONFIG = { VAPID_PUBLIC_KEY: 'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };\n", encoding='utf-8')
            with self.assertRaisesRegex(web_push.WebPushError, 'public key mismatch'):
                web_push.load_sender(env=env, config_path=config)

    def test_generate_key_is_exclusive_private_600_and_outputs_public_only(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'key.pem'
            public = web_push.generate_key(path)
            self.assertRegex(public, r'^[A-Za-z0-9_-]{87}$')
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            private_text = path.read_text(encoding='ascii')
            self.assertIn('PRIVATE KEY', private_text)
            self.assertNotIn(private_text, public)
            with self.assertRaisesRegex(web_push.WebPushError, 'already exists'):
                web_push.generate_key(path)

    def test_payload_and_subscription_shape_are_bounded(self):
        with self.assertRaises(web_push.WebPushError):
            web_push._payload_bytes({'title': 't', 'body': 'b', 'route': 'https://evil.test'})
        with self.assertRaises(web_push.WebPushError):
            web_push._payload_bytes({'title': 't', 'body': 'b', 'route': '/r', 'extra': 'x'})
        with self.assertRaises(web_push.WebPushError):
            web_push.encrypt_payload(b'x' * 3994, b'x' * 65, b'x' * 16)


if __name__ == '__main__':
    unittest.main()
