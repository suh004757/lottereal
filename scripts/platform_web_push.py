#!/usr/bin/env python3
"""Small RFC 8291/8292 Web Push sender for private alert workers."""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import stat
import struct
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

try:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ModuleNotFoundError as exc:
    # An unconfigured watcher does not require the optional transport runtime.
    if exc.name != 'cryptography':
        raise
    ec = None

PRIVATE_DIRECTORY = Path('/opt/data/private/lottereal-kakao')
DEFAULT_PRIVATE_KEY = PRIVATE_DIRECTORY / 'vapid-private.pem'
DEFAULT_CONFIG = Path(__file__).resolve().parents[1] / 'public' / 'js' / 'alertConfig.mjs'
PRIVATE_KEY_ENV = 'LOTTEREAL_VAPID_PRIVATE_KEY'
SUBJECT_ENV = 'LOTTEREAL_VAPID_SUBJECT'
DEFAULT_SUBJECT = 'https://lottes.co.kr/'
TIMEOUT_SECONDS = 12
MAX_RESPONSE_BODY = 4096
MAX_PLAINTEXT = 3993
RECORD_SIZE = 4096
PUBLIC_KEY_PATTERN = re.compile(r"\bVAPID_PUBLIC_KEY\s*:\s*'([A-Za-z0-9_-]+)'")


class WebPushError(RuntimeError):
    """A local contract or remote request failed without exposing secrets."""


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def _decode_b64url(value: object, *, length: int) -> bytes:
    if not isinstance(value, str) or not value or len(value) > 256:
        raise WebPushError('invalid Web Push subscription')
    try:
        raw = base64.b64decode(value + '=' * (-len(value) % 4), altchars=b'-_', validate=True)
    except (ValueError, TypeError):
        raise WebPushError('invalid Web Push subscription') from None
    if len(raw) != length:
        raise WebPushError('invalid Web Push subscription')
    return raw


def _public_bytes(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def _hkdf_extract(salt: bytes, material: bytes) -> bytes:
    return hmac.new(salt, material, hashlib.sha256).digest()


def _hkdf_expand(prk: bytes, info: bytes, length: int) -> bytes:
    if not 0 < length <= 32:
        raise ValueError('unsupported HKDF output length')
    return hmac.new(prk, info + b'\x01', hashlib.sha256).digest()[:length]


def encrypt_payload(plaintext: bytes, ua_public: bytes, auth_secret: bytes, *,
                    sender_private: ec.EllipticCurvePrivateKey | None = None,
                    salt: bytes | None = None) -> bytes:
    """Build one RFC 8188 aes128gcm record as constrained by RFC 8291."""
    if not isinstance(plaintext, bytes) or len(plaintext) > MAX_PLAINTEXT:
        raise WebPushError('Web Push payload is too large')
    if len(ua_public) != 65 or len(auth_secret) != 16:
        raise WebPushError('invalid Web Push subscription')
    try:
        receiver = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    except ValueError:
        raise WebPushError('invalid Web Push subscription') from None
    sender_private = sender_private or ec.generate_private_key(ec.SECP256R1())
    if not isinstance(sender_private.curve, ec.SECP256R1):
        raise WebPushError('invalid sender key')
    salt = salt if salt is not None else os.urandom(16)
    if len(salt) != 16:
        raise WebPushError('invalid encryption salt')
    sender_public = _public_bytes(sender_private.public_key())
    shared = sender_private.exchange(ec.ECDH(), receiver)
    key_info = b'WebPush: info\x00' + ua_public + sender_public
    key_prk = _hkdf_extract(auth_secret, shared)
    ikm = _hkdf_expand(key_prk, key_info, 32)
    prk = _hkdf_extract(salt, ikm)
    cek = _hkdf_expand(prk, b'Content-Encoding: aes128gcm\x00', 16)
    nonce = _hkdf_expand(prk, b'Content-Encoding: nonce\x00', 12)
    ciphertext = AESGCM(cek).encrypt(nonce, plaintext + b'\x02', None)
    body = salt + struct.pack('!I', RECORD_SIZE) + bytes((len(sender_public),)) + sender_public + ciphertext
    if len(body) > RECORD_SIZE:
        raise WebPushError('Web Push payload is too large')
    return body


def _allowed_endpoint(endpoint: object) -> tuple[str, str]:
    if not isinstance(endpoint, str) or not endpoint or len(endpoint) > 4096:
        raise WebPushError('invalid Web Push endpoint')
    if not re.fullmatch(r'https://[a-z0-9.-]+(?::443)?/[!-~]*', endpoint) or '#' in endpoint or '\\' in endpoint:
        raise WebPushError('invalid Web Push endpoint')
    try:
        parsed = urlsplit(endpoint)
        host = (parsed.hostname or '').lower()
        port = parsed.port
    except ValueError:
        raise WebPushError('invalid Web Push endpoint') from None
    allowed = (
        host in {'fcm.googleapis.com', 'updates.push.services.mozilla.com'}
        or (host.endswith('.push.apple.com') and host != 'push.apple.com')
        or (host.endswith('.notify.windows.com') and host != 'notify.windows.com')
    )
    if (parsed.scheme != 'https' or not allowed or parsed.username is not None
            or parsed.password is not None or port not in (None, 443)
            or not parsed.path.startswith('/') or parsed.fragment):
        raise WebPushError('invalid Web Push endpoint')
    return endpoint, f'https://{host}'


def _valid_subject(subject: object) -> bool:
    if not isinstance(subject, str) or not subject or len(subject) > 512:
        return False
    parsed = urlsplit(subject)
    if parsed.scheme == 'mailto':
        return bool(parsed.path) and not parsed.netloc and not parsed.fragment
    return parsed.scheme == 'https' and bool(parsed.hostname) and parsed.username is None and not parsed.fragment


def _jwt(private_key: ec.EllipticCurvePrivateKey, audience: str, subject: str, now: int) -> str:
    header = _b64url(json.dumps({'typ': 'JWT', 'alg': 'ES256'}, separators=(',', ':')).encode())
    claims = _b64url(json.dumps(
        {'aud': audience, 'exp': now + 12 * 60 * 60, 'sub': subject}, separators=(',', ':'),
    ).encode())
    signing_input = f'{header}.{claims}'.encode('ascii')
    der = private_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    signature = r.to_bytes(32, 'big') + s.to_bytes(32, 'big')
    return f'{header}.{claims}.{_b64url(signature)}'


def _payload_bytes(payload: object) -> bytes:
    if not isinstance(payload, dict) or set(payload) != {'title', 'body', 'route'}:
        raise WebPushError('invalid Web Push payload')
    title, body, route = (payload[name] for name in ('title', 'body', 'route'))
    if (not isinstance(title, str) or not 0 < len(title) <= 120
            or not isinstance(body, str) or len(body) > 1000 or (not body and route != 'feedback')
            or route not in ('requests', 'members', 'intros', 'listings', 'seeks', 'inquiries', 'withdrawals', 'feedback')
            or len(route) > 512 or any(ord(char) < 32 for char in title + body + route)):
        raise WebPushError('invalid Web Push payload')
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')
    if len(encoded) > MAX_PLAINTEXT:
        raise WebPushError('Web Push payload is too large')
    return encoded


class Sender:
    def __init__(self, private_key: ec.EllipticCurvePrivateKey, subject: str, *, opener=None, clock=time.time):
        self._private_key = private_key
        self._public = _public_bytes(private_key.public_key())
        self._subject = subject
        self._open = opener or build_opener(ProxyHandler({}), NoRedirects()).open
        self._clock = clock

    @property
    def public_key(self) -> str:
        return _b64url(self._public)

    def send(self, subscription: dict, payload: dict) -> int:
        if not isinstance(subscription, dict) or set(subscription) != {'endpoint', 'p256dh', 'auth'}:
            raise WebPushError('invalid Web Push subscription')
        endpoint, audience = _allowed_endpoint(subscription['endpoint'])
        ua_public = _decode_b64url(subscription['p256dh'], length=65)
        auth_secret = _decode_b64url(subscription['auth'], length=16)
        encrypted = encrypt_payload(_payload_bytes(payload), ua_public, auth_secret)
        token = _jwt(self._private_key, audience, self._subject, int(self._clock()))
        request = Request(endpoint, data=encrypted, method='POST', headers={
            'Authorization': f'vapid t={token}, k={self.public_key}',
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'TTL': '3600',
            'Urgency': 'high',
        })
        try:
            with self._open(request, timeout=TIMEOUT_SECONDS) as response:
                if len(response.read(MAX_RESPONSE_BODY + 1)) > MAX_RESPONSE_BODY:
                    raise WebPushError('Web Push response too large')
                if not 200 <= response.status < 300:
                    raise WebPushError('Web Push request rejected')
                return response.status
        except HTTPError as exc:
            try:
                exc.read(MAX_RESPONSE_BODY + 1)
            finally:
                exc.close()
            if exc.code in (404, 410):
                return exc.code
            raise WebPushError('Web Push request rejected') from None
        except WebPushError:
            raise
        except Exception:
            raise WebPushError('Web Push request failed') from None


def _read_private_key(path: Path) -> ec.EllipticCurvePrivateKey | None:
    try:
        metadata = path.lstat()
    except FileNotFoundError:
        return None
    if (not stat.S_ISREG(metadata.st_mode) or stat.S_IMODE(metadata.st_mode) != 0o600
            or path.is_symlink()):
        raise WebPushError('unsafe VAPID private key')
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as source:
            key = serialization.load_pem_private_key(source.read(8193), password=None)
    except (OSError, ValueError, TypeError):
        raise WebPushError('invalid VAPID private key') from None
    if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
        raise WebPushError('invalid VAPID private key')
    return key


def _configured_public_key(path: Path) -> str | None:
    try:
        source = path.read_text(encoding='utf-8')
    except (OSError, UnicodeError):
        return None
    matches = PUBLIC_KEY_PATTERN.findall(source)
    return matches[0] if len(matches) == 1 and matches[0] else None


def load_sender(*, env: dict[str, str] | None = None, config_path: Path = DEFAULT_CONFIG,
                opener=None, clock=time.time) -> Sender | None:
    """Load a configured sender, or return None when the feature is not configured."""
    values = os.environ if env is None else env
    key_path = Path(values.get(PRIVATE_KEY_ENV, str(DEFAULT_PRIVATE_KEY)))
    public = _configured_public_key(config_path)
    if public is None or not os.path.lexists(key_path):
        return None  # Without its private key this installation does not send.
    if ec is None:
        raise WebPushError('Web Push crypto runtime unavailable')
    key = _read_private_key(key_path)
    if key is None:
        return None
    subject = values.get(SUBJECT_ENV, DEFAULT_SUBJECT)
    if not _valid_subject(subject):
        raise WebPushError('invalid VAPID subject')
    sender = Sender(key, subject, opener=opener, clock=clock)
    if not hmac.compare_digest(sender.public_key, public):
        raise WebPushError('VAPID public key mismatch')
    return sender


def generate_key(path: Path) -> str:
    """Create a P-256 private key exactly once and return only its public key."""
    if ec is None:
        raise WebPushError('Web Push crypto runtime unavailable')
    if not path.parent.is_dir() or path.parent.is_symlink():
        raise WebPushError('VAPID key directory unavailable')
    key = ec.generate_private_key(ec.SECP256R1())
    private = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    )
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, 'wb') as output:
            os.fchmod(output.fileno(), 0o600)
            output.write(private)
            output.flush()
            os.fsync(output.fileno())
    except FileExistsError:
        raise WebPushError('VAPID private key already exists') from None
    except OSError:
        raise WebPushError('VAPID private key could not be created') from None
    return _b64url(_public_bytes(key.public_key()))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--generate-key', action='store_true', help='Create the configured private key and print its public key')
    args = parser.parse_args(argv)
    if not args.generate_key:
        parser.error('--generate-key is required')
    path = Path(os.environ.get(PRIVATE_KEY_ENV, str(DEFAULT_PRIVATE_KEY)))
    try:
        print(generate_key(path))
        return 0
    except WebPushError as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
