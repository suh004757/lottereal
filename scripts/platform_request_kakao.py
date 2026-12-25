"""Private recipient storage and Kakao transport for the platform watcher."""
from __future__ import annotations

from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import tempfile
from typing import TypedDict
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from lottereal_gmail_inquiry_watch import update_private_env
from lottereal_supabase import load_env

DEFAULT_RECIPIENTS_PATH = Path('/opt/data/private/lottereal-kakao/recipients.json')
DAY = 86400
WEEK = 7 * DAY
PREFIX = 'LOTTEREAL_KAKAO_'


class Recipient(TypedDict):
    refresh_token: str
    obtained_at: int
    expires_in: int


class InvalidRecipients(RuntimeError):
    pass


class InvalidGrant(RuntimeError):
    pass


class ChangedRecipient(RuntimeError):
    pass


class LockBusy(RuntimeError):
    pass


def valid_label(label: str) -> bool:
    return re.fullmatch(r'[a-z0-9_]{1,20}', label) is not None


def valid_epoch(value: object) -> bool:
    return type(value) is int and 0 <= value <= 253402300799


def _valid_token(value: object) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r'[!-~]+', value))


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InvalidRecipients('duplicate recipient field')
        result[key] = value
    return result


def read_recipients(path: Path) -> dict[str, Recipient] | None:
    try:
        metadata = path.lstat()
    except FileNotFoundError:
        return None
    if (not stat.S_ISREG(metadata.st_mode) or stat.S_IMODE(metadata.st_mode) != 0o600
            or stat.S_IMODE(path.parent.lstat().st_mode) != 0o700
            or path.parent.is_symlink()):
        raise InvalidRecipients('unsafe recipient file permissions or type')
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), encoding='utf-8') as stream:
            roster = json.load(stream, object_pairs_hook=_unique_object)
    except (OSError, UnicodeError, ValueError) as exc:
        raise InvalidRecipients('unreadable recipient file') from exc
    if not isinstance(roster, dict):
        raise InvalidRecipients('invalid recipient file')
    for label, item in roster.items():
        if (not valid_label(label) or not isinstance(item, dict)
                or set(item) != {'refresh_token', 'obtained_at', 'expires_in'}
                or not _valid_token(item['refresh_token'])
                or not valid_epoch(item['obtained_at']) or item['obtained_at'] == 0
                or not valid_epoch(item['expires_in']) or item['expires_in'] == 0):
            raise InvalidRecipients('invalid recipient entry')
    return roster


def _env_epoch(value: str) -> int:
    if not re.fullmatch(r'[0-9]{1,12}', value):
        return 0
    number = int(value)
    return number if valid_epoch(number) else 0


def env_owner(values: dict[str, str]) -> Recipient | None:
    token = values.get(PREFIX + 'REFRESH_TOKEN', '')
    if not token:
        return None
    if not _valid_token(token):
        raise InvalidRecipients('invalid owner configuration')
    return {
        'refresh_token': token,
        'obtained_at': _env_epoch(values.get(PREFIX + 'REFRESH_OBTAINED_AT',
                                             values.get(PREFIX + 'TOKEN_OBTAINED_AT', ''))),
        'expires_in': _env_epoch(values.get(PREFIX + 'REFRESH_EXPIRES_IN', '')),
    }


@contextmanager
def file_lock(path: Path, *, blocking: bool = True):
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'a') as stream:
        os.fchmod(stream.fileno(), 0o600)
        try:
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
        except BlockingIOError as exc:
            raise LockBusy from exc
        yield


def write_private_json(path: Path, payload: object) -> None:
    descriptor, temp_path = tempfile.mkstemp(prefix=f'.{path.name}.', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
            json.dump(payload, output, ensure_ascii=True, sort_keys=True, separators=(',', ':'))
            output.write('\n')
            output.flush()
            os.fsync(output.fileno())
        os.replace(temp_path, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(temp_path).unlink(missing_ok=True)


def refresh(values: dict[str, str], recipient: Recipient, *, opener=urlopen) -> dict:
    client_id = values.get(PREFIX + 'REST_API_KEY', '')
    client_secret = (values.get(PREFIX + 'CLIENT_SECRET', '')
                     or values.get(PREFIX + 'CLIENT_Login_SECRET', ''))
    if not client_id or not client_secret:
        raise RuntimeError('Kakao app configuration unavailable')
    request = Request(
        'https://kauth.kakao.com/oauth/token',
        data=urlencode({'grant_type': 'refresh_token', 'client_id': client_id,
                        'client_secret': client_secret, 'refresh_token': recipient['refresh_token']}).encode(),
        headers={'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'},
    )
    try:
        with opener(request, timeout=20) as response:
            body = json.load(response)
    except HTTPError as exc:
        with exc:
            try:
                body = json.load(exc)
            except (ValueError, OSError):
                body = None
        if exc.code == 400 and isinstance(body, dict) and body.get('error') == 'invalid_grant':
            raise InvalidGrant('Kakao connection rejected') from None
        raise RuntimeError('Kakao token request failed') from None
    if isinstance(body, dict) and body.get('error') == 'invalid_grant':
        raise InvalidGrant('Kakao connection rejected')
    if (not isinstance(body, dict) or not _valid_token(body.get('access_token'))
            or not valid_epoch(body.get('expires_in')) or body['expires_in'] == 0):
        raise RuntimeError('invalid Kakao token response')
    if 'refresh_token' in body and (not _valid_token(body['refresh_token'])
            or not valid_epoch(body.get('refresh_token_expires_in')) or body['refresh_token_expires_in'] == 0):
        raise RuntimeError('invalid Kakao rotation response')
    return body


def send_message(access_token: str, message: str, destination: str, *, opener=urlopen,
                 button_title='관리자 화면 열기') -> None:
    if not 0 < len(message.encode('utf-16-le')) <= 400:
        raise ValueError('Kakao text template length invalid')
    template = {'object_type': 'text', 'text': message, 'button_title': button_title,
                'link': {'web_url': destination, 'mobile_web_url': destination}}
    request = Request(
        'https://kapi.kakao.com/v2/api/talk/memo/default/send',
        data=urlencode({'template_object': json.dumps(template, ensure_ascii=False)}).encode(),
        headers={'Authorization': f'Bearer {access_token}',
                 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'},
    )
    with opener(request, timeout=20) as response:
        body = json.load(response)
    if not isinstance(body, dict) or type(body.get('result_code')) is not int or body['result_code'] != 0:
        raise RuntimeError('Kakao message rejected')


def _mirror_owner(env_path: Path, recipient: Recipient, token: dict, now: int) -> None:
    updates = {PREFIX + 'ACCESS_TOKEN': token['access_token'],
               PREFIX + 'ACCESS_EXPIRES_IN': str(token['expires_in']),
               PREFIX + 'TOKEN_OBTAINED_AT': str(now),
               PREFIX + 'REFRESH_TOKEN': recipient['refresh_token'],
               PREFIX + 'REFRESH_OBTAINED_AT': str(recipient['obtained_at']),
               PREFIX + 'REFRESH_EXPIRES_IN': str(recipient['expires_in'])}
    # The existing helper opens a named temp file; create it privately first.
    temporary = env_path.with_name(f'.{env_path.name}.{os.getpid()}.tmp')
    os.close(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    try:
        update_private_env(env_path, updates)
    finally:
        temporary.unlink(missing_ok=True)


def save_refresh(path: Path, env_path: Path, from_file: bool, label: str,
                 previous: Recipient, token: dict, now: int) -> Recipient:
    current: Recipient = previous
    if 'refresh_token' in token:
        current = {'refresh_token': token['refresh_token'], 'obtained_at': now,
                   'expires_in': token['refresh_token_expires_in']}
    # The connector must use this same stable sidecar lock, not the replaced inode.
    lock_path = path.with_suffix(path.suffix + '.lock')
    if not from_file and not path.parent.is_dir():
        # Legacy-only deployments need no recipient directory or sidecar.
        return _save_locked(path, env_path, from_file, label, previous, current, token, now)
    with file_lock(lock_path):
        return _save_locked(path, env_path, from_file, label, previous, current, token, now)


def _save_locked(path: Path, env_path: Path, from_file: bool, label: str,
                 previous: Recipient, current: Recipient, token: dict, now: int) -> Recipient:
    latest = read_recipients(path)
    if from_file:
        if latest is None or latest.get(label) != previous:
            raise ChangedRecipient('recipient changed during refresh')
        if current != previous:
            latest[label] = current
            write_private_json(path, latest)
    elif latest is not None or env_owner(load_env(env_path, include_process=False)) != previous:
        raise ChangedRecipient('owner changed during refresh')
    if label == 'owner':
        _mirror_owner(env_path, current, token, now)
    return current


def remaining_seconds(recipient: Recipient, now: int) -> int | None:
    if not recipient['obtained_at'] or not recipient['expires_in']:
        return None
    return recipient['obtained_at'] + recipient['expires_in'] - now
