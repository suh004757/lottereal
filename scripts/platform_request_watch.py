#!/usr/bin/env python3
"""Count-only platform request watcher; dry-run unless --send is explicit."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import sys
from typing import TypedDict
from urllib.request import Request, urlopen

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from lottereal_gmail_inquiry_watch import send_kakao_owner_alert, update_private_env
from lottereal_supabase import load_env

DEFAULT_ENV_PATH = Path('/opt/data/.env')
DEFAULT_STATE_PATH = Path('/opt/data/state/lottereal/platform-request-watch.json')
INITIAL_CURSOR = '1970-01-01T00:00:00Z'
STATE_VERSION = 1
REQUESTS_URL = 'https://lottes.co.kr/admin/dashboard.html#pf-requests'
MEMBERS_URL = 'https://lottes.co.kr/admin/dashboard.html'


class CountSnapshot(TypedDict):
    listing_count: int
    withdrawal_count: int
    fence_at: str
    observed_at: str


class InvalidState(RuntimeError):
    """The cursor file cannot be trusted and must be inspected manually."""


def _parse_timestamp(value: object) -> datetime:
    if not isinstance(value, str) or not re.fullmatch(
        r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+]00:00)', value
    ):
        raise ValueError('timestamp must be UTC')
    parsed = datetime.fromisoformat(value[:-1] + '+00:00' if value.endswith('Z') else value)
    if parsed.tzinfo is None:
        raise ValueError('timestamp must be timezone-aware')
    return parsed.astimezone(timezone.utc)


def _timestamp(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')


def empty_state() -> dict[str, object]:
    return {'version': STATE_VERSION, 'cursor': INITIAL_CURSOR}


def validate_state(payload: object) -> dict[str, object]:
    if not isinstance(payload, dict) or set(payload) != {'version', 'cursor'}:
        raise InvalidState('invalid platform request watcher state')
    if payload.get('version') != STATE_VERSION:
        raise InvalidState('unsupported platform request watcher state version')
    if not isinstance(payload.get('cursor'), str) or not payload['cursor'].endswith('Z'):
        raise InvalidState('platform request watcher cursor is not canonical')
    try:
        _parse_timestamp(payload.get('cursor'))
    except (TypeError, ValueError, OverflowError) as exc:
        raise InvalidState('invalid platform request watcher cursor') from exc
    return {'version': STATE_VERSION, 'cursor': payload['cursor']}


def load_state(path: Path) -> dict[str, object]:
    if not path.exists():
        return empty_state()
    try:
        payload = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise InvalidState('unreadable platform request watcher state') from exc
    return validate_state(payload)


def _fsync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def write_state(path: Path, state: dict[str, object]) -> None:
    payload = validate_state(state)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f'.{path.name}.{os.getpid()}.tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
            json.dump(payload, output, ensure_ascii=True, sort_keys=True, separators=(',', ':'))
            output.write('\n')
            output.flush()
            os.fchmod(output.fileno(), 0o600)
            os.fsync(output.fileno())
        os.replace(temporary, path)
        os.chmod(path, 0o600)
        _fsync_directory(path.parent)
    finally:
        if temporary.exists():
            temporary.unlink()


def fetch_counts(values: dict[str, str], since: str, *, opener=urlopen) -> CountSnapshot:
    _parse_timestamp(since)
    base_url = values.get('SUPABASE_URL', '').rstrip('/')
    key = values.get('SUPABASE_SECRET_KEY') or values.get('SUPABASE_SERVICE_ROLE_KEY')
    if not base_url.startswith(('https://', 'http://127.0.0.1:', 'http://localhost:')) or not key:
        raise RuntimeError('Supabase service configuration unavailable')
    request = Request(
        f'{base_url}/rest/v1/rpc/pf_request_watch_counts',
        data=json.dumps({'since': since}).encode('ascii'),
        method='POST',
        headers={
            'apikey': key,
            'Authorization': f'Bearer {key}',
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'User-Agent': 'Hermes-LotteReal-Request-Watcher',
        },
    )
    with opener(request, timeout=30) as response:
        if not 200 <= response.status < 300:
            raise RuntimeError('request count RPC failed')
        body = json.load(response)
    if not isinstance(body, list) or len(body) != 1 or not isinstance(body[0], dict):
        raise RuntimeError('request count RPC returned an invalid shape')
    row = body[0]
    if set(row) != {'listing_count', 'withdrawal_count', 'fence_at', 'observed_at'}:
        raise RuntimeError('request count RPC returned unexpected fields')
    listing = row['listing_count']
    withdrawal = row['withdrawal_count']
    if (not isinstance(listing, int) or isinstance(listing, bool) or listing < 0
            or not isinstance(withdrawal, int) or isinstance(withdrawal, bool) or withdrawal < 0):
        raise RuntimeError('request count RPC returned invalid counts')
    try:
        fence = _parse_timestamp(row['fence_at'])
        observed = _parse_timestamp(row['observed_at'])
    except (TypeError, ValueError, OverflowError) as exc:
        raise RuntimeError('request count RPC returned invalid timestamps') from exc
    if fence < _parse_timestamp(since) or fence < observed:
        raise RuntimeError('request count RPC returned an invalid fence')
    return {
        'listing_count': listing,
        'withdrawal_count': withdrawal,
        'fence_at': _timestamp(fence),
        'observed_at': _timestamp(observed),
    }


def build_alert(listing_count: int, withdrawal_count: int) -> str:
    lines = []
    if listing_count:
        lines.extend([f'잠실살이 집 내놓기 새 접수 {listing_count}건', REQUESTS_URL])
    if withdrawal_count:
        lines.extend([f'잠실살이 회원 탈퇴 요청 {withdrawal_count}건', MEMBERS_URL])
    return '\n'.join(lines)


def process(
    values: dict[str, str],
    state_path: Path,
    *,
    send: bool,
    fetcher=fetch_counts,
    sender=send_kakao_owner_alert,
    env_path: Path | None = None,
) -> CountSnapshot:
    state = load_state(state_path)  # Corruption fails closed before any RPC or send.
    snapshot = fetcher(values, str(state['cursor']))
    listing = int(snapshot['listing_count'])
    withdrawal = int(snapshot['withdrawal_count'])
    if not send or listing + withdrawal == 0:
        return snapshot

    updates = sender(values, build_alert(listing, withdrawal))
    if env_path is not None and updates:
        try:
            update_private_env(env_path, updates)
            values.update(updates)
        except Exception:
            pass
    write_state(state_path, {'version': STATE_VERSION, 'cursor': snapshot['fence_at']})
    return snapshot


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description='Watch new platform requests (dry-run by default).')
    parser.add_argument('--send', action='store_true', help='send a count-only Kakao alert and consume the fence')
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    env_path = Path(os.environ.get('LOTTEREAL_ENV', DEFAULT_ENV_PATH))
    state_path = Path(os.environ.get('LOTTEREAL_PLATFORM_REQUEST_WATCH_STATE', DEFAULT_STATE_PATH))
    state_path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = state_path.with_suffix(state_path.suffix + '.lock')
    descriptor = os.open(lock_path, os.O_RDWR | os.O_CREAT, 0o600)
    with os.fdopen(descriptor, 'a+', encoding='utf-8') as lock_file:
        os.fchmod(lock_file.fileno(), 0o600)
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        values = load_env(env_path)
        snapshot = process(values, state_path, send=args.send, env_path=env_path)
        if not args.send:
            message = build_alert(snapshot['listing_count'], snapshot['withdrawal_count'])
            if message:
                print(message)
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception:
        print('Platform request watcher failed.', file=sys.stderr)
        raise SystemExit(1) from None
