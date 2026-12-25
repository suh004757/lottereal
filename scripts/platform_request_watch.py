#!/usr/bin/env python3
"""Count-only platform request watcher; dry-run unless --send is explicit."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import TypedDict
from urllib.request import Request, urlopen

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from lottereal_supabase import load_env
from platform_request_kakao import (
    DAY, WEEK, DEFAULT_RECIPIENTS_PATH, PREFIX, ChangedRecipient, InvalidGrant,
    InvalidRecipients, LockBusy, Recipient, env_owner, file_lock, read_recipients, refresh,
    remaining_seconds, save_refresh, send_message, valid_epoch, valid_label, write_private_json,
)

DEFAULT_ENV_PATH = Path('/opt/data/.env')
DEFAULT_STATE_PATH = Path('/opt/data/state/lottereal/platform-request-watch.json')
INITIAL_CURSOR = '1970-01-01T00:00:00Z'
STATE_VERSION = 2
REQUESTS_URL = 'https://lottes.co.kr/admin/dashboard.html#pf-requests'
MEMBERS_URL = 'https://lottes.co.kr/admin/dashboard.html'


class CountSnapshot(TypedDict):
    listing_count: int
    withdrawal_count: int
    fence_at: str
    observed_at: str


class InvalidState(RuntimeError):
    """The cursor file cannot be trusted and must be inspected manually."""


class RecipientState(TypedDict):
    cursor: str
    obtained_at: int
    checked_at: int
    disconnected: bool
    warned_at: int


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


def _validate_cursor(cursor: object) -> None:
    if not isinstance(cursor, str) or not cursor.endswith('Z'):
        raise InvalidState('platform request watcher cursor is not canonical')
    try:
        _parse_timestamp(cursor)
    except (ValueError, OverflowError) as exc:
        raise InvalidState('invalid platform request watcher cursor') from exc


def validate_state(payload: object) -> dict:
    if isinstance(payload, dict) and type(payload.get('version')) is int:
        if payload['version'] == 1 and set(payload) == {'version', 'cursor'}:
            _validate_cursor(payload['cursor'])
            return payload
        if (payload['version'] == STATE_VERSION and set(payload) == {'version', 'recipients'}
                and isinstance(payload['recipients'], dict)):
            for label, entry in payload['recipients'].items():
                if (not valid_label(label) or not isinstance(entry, dict)
                        or set(entry) != set(RecipientState.__annotations__)
                        or type(entry['disconnected']) is not bool
                        or not all(valid_epoch(entry[key]) for key in ('obtained_at', 'checked_at', 'warned_at'))):
                    raise InvalidState('invalid recipient state')
                _validate_cursor(entry['cursor'])
            return payload
    raise InvalidState('invalid platform request watcher state')


def load_state(path: Path) -> dict | None:
    try:
        payload = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise InvalidState('unreadable platform request watcher state') from exc
    return validate_state(payload)


def write_state(path: Path, state: dict) -> None:
    payload = validate_state(state)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_private_json(path, payload)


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


def _roster(values: dict[str, str], path: Path) -> tuple[dict[str, Recipient], bool]:
    recipients = read_recipients(path)
    if recipients is not None:
        return recipients, True
    owner = env_owner(values)
    return ({'owner': owner} if owner is not None else {}), False


def _recipient_states(previous: dict | None, recipients: dict[str, Recipient],
                      from_file: bool, now: int) -> dict[str, RecipientState]:
    existing = previous.get('recipients', {}) if previous else {}
    entries: dict[str, RecipientState] = {}
    for label, record in sorted(recipients.items()):
        obtained = record['obtained_at']
        if label in existing:
            # A reauthorization resumes the same label's unconsumed requests.
            entry = existing[label].copy()
            if entry['obtained_at'] != obtained:
                entry.update(obtained_at=obtained, checked_at=0, disconnected=False)
        else:
            if label == 'owner' and previous and previous['version'] == 1:
                cursor = previous['cursor']
            elif label == 'owner' and not from_file and previous is None:
                cursor = INITIAL_CURSOR
            else:
                cursor = _timestamp(datetime.fromtimestamp(obtained or now, timezone.utc))
            entry = RecipientState(cursor=cursor, obtained_at=obtained, checked_at=0,
                                   disconnected=False, warned_at=0)
        entries[label] = entry
    return entries


def _warning(labels: list[str]) -> str:
    prefix = '카카오 알림 연결이 끊긴 사람이 있습니다'
    for count in range(min(len(labels), 90), 0, -1):
        suffix = f' 외 {len(labels) - count}명' if count < len(labels) else ''
        message = f'{prefix}({", ".join(labels[:count])}{suffix})'
        if len(message) <= 200:
            return message
    raise AssertionError('no warning labels')


def process(values: dict[str, str], state_path: Path, recipients_path: Path, env_path: Path, *,
            send: bool, status: bool = False, now: int | None = None, opener=urlopen,
            sender=send_message) -> int:
    now = int(time.time()) if now is None else now
    previous = load_state(state_path)
    recipients, from_file = _roster(values, recipients_path)
    entries = _recipient_states(previous, recipients, from_file, now)
    if status:
        for label, recipient in sorted(recipients.items()):
            remaining = remaining_seconds(recipient, now)
            health = _health(entries[label], remaining)
            days = '-' if remaining is None else str(max(0, remaining // DAY))
            print(f'{label}\t{days}\t{health}')
        return 0
    if not send:
        if entries:
            cursor = min((entry['cursor'] for entry in entries.values()), key=_parse_timestamp)
            snapshot = fetch_counts(values, cursor, opener=opener)
            message = build_alert(snapshot['listing_count'], snapshot['withdrawal_count'])
            if message:
                print(message)
        return 0
    if not recipients and not from_file:
        raise RuntimeError('Kakao owner configuration unavailable')
    return _deliver(values, state_path, recipients_path, env_path, now, previous,
                    recipients, entries, from_file, opener, sender)


def _health(entry: RecipientState, remaining: int | None) -> str:
    if entry['disconnected']:
        return 'disconnected'
    if remaining is None:
        return 'expiry_unknown'
    if remaining <= 0:
        return 'expired'
    return 'expiring' if remaining <= WEEK else 'connected'


def _deliver(values, state_path, recipients_path, env_path, now, previous, recipients,
             entries, from_file, opener, sender) -> int:
    state = {'version': STATE_VERSION, 'recipients': entries}

    def checkpoint():
        write_state(state_path, state)

    if previous != state:
        checkpoint()

    access: dict[str, str | None] = {}
    snapshots: dict[str, CountSnapshot | None] = {}
    failed = False

    def get_access(label):
        nonlocal failed
        if label not in access:
            entry, recipient = entries[label], recipients[label]
            access[label] = None  # No duplicate refresh attempt in this run.
            try:
                token = refresh(values, recipient, opener=opener)
                renewed = save_refresh(recipients_path, env_path, from_file, label, recipient, token, now)
            except InvalidGrant:
                entry['disconnected'] = True
                checkpoint()
            except InvalidRecipients:
                raise
            except ChangedRecipient:
                # The connector won; reconsider the new connection next run.
                pass
            except Exception:
                failed = True
            else:
                recipients[label] = renewed
                entry.update(obtained_at=renewed['obtained_at'], checked_at=now)
                checkpoint()
                access[label] = token['access_token']
        return access[label]

    def deliver(label, message, destination):
        access_token = get_access(label)
        if access_token is None:
            return False
        try:
            sender(access_token, message, destination, opener=opener)
        except Exception:
            return False
        return True

    for label, entry in entries.items():
        recipient = recipients[label]
        if _health(entry, remaining_seconds(recipient, now)) in {'expired', 'disconnected'}:
            continue
        owner_unsynced = (label == 'owner' and from_file
                          and values.get(PREFIX + 'REFRESH_TOKEN') != recipient['refresh_token'])
        if not entry['checked_at'] or now - entry['checked_at'] >= WEEK or owner_unsynced:
            get_access(label)
        if entry['disconnected']:
            continue
        cursor = entry['cursor']
        if cursor not in snapshots:
            try:
                snapshots[cursor] = fetch_counts(values, cursor, opener=opener)
            except Exception:
                snapshots[cursor] = None
                failed = True
        snapshot = snapshots[cursor]
        if snapshot is None:
            continue
        listing, withdrawal = snapshot['listing_count'], snapshot['withdrawal_count']
        message = build_alert(listing, withdrawal)
        if message and not deliver(label, message, REQUESTS_URL if listing else MEMBERS_URL):
            failed = True
            continue
        entry['cursor'] = snapshot['fence_at']
        checkpoint()  # Persist the successful recipient before attempting another send.

    def affected_labels():
        return {label for label, entry in entries.items()
                if _health(entry, remaining_seconds(recipients[label], now))
                in {'disconnected', 'expired', 'expiring'}}

    affected = affected_labels()
    if affected:
        candidates = []
        for label, entry in entries.items():
            if (not affected - {label}
                    or _health(entry, remaining_seconds(recipients[label], now)) in {'expired', 'disconnected'}):
                continue
            recent = bool(entry['warned_at'] and now - entry['warned_at'] < DAY)
            if recent or get_access(label):
                candidates.append((label, recent))
        # The warning itself can require a refresh that discovers more broken connections.
        affected = affected_labels()
        warned = False
        for label, recent in candidates:
            others = sorted(affected - {label})
            if not others:
                continue
            if recent:
                warned = True
            elif deliver(label, _warning(others), MEMBERS_URL):
                entries[label]['warned_at'] = now
                checkpoint()
                warned = True
        if affected and not warned:
            print('카카오 알림 연결 경고를 받을 수 있는 사람이 없습니다.', file=sys.stderr)
            return 1
    if failed:
        print('일부 카카오 알림 처리에 실패했습니다.', file=sys.stderr)
        return 1
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description='Watch new platform requests (dry-run by default).')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--send', action='store_true', help='refresh connections and send count-only Kakao alerts')
    mode.add_argument('--status', action='store_true', help='show recipient labels, remaining days and connection status')
    return parser


def main(argv: list[str] | None = None, *, opener=urlopen, sender=send_message) -> int:
    args = _parser().parse_args(argv)
    env_path = Path(os.environ.get('LOTTEREAL_ENV', DEFAULT_ENV_PATH))
    state_path = Path(os.environ.get('LOTTEREAL_PLATFORM_REQUEST_WATCH_STATE', DEFAULT_STATE_PATH))
    recipients_path = Path(os.environ.get('LOTTEREAL_PLATFORM_REQUEST_WATCH_RECIPIENTS', DEFAULT_RECIPIENTS_PATH))
    lock_path = state_path.with_suffix(state_path.suffix + '.lock')
    try:
        if args.send:
            state_path.parent.mkdir(parents=True, exist_ok=True)
            with file_lock(lock_path, blocking=False):
                return process(load_env(env_path), state_path, recipients_path, env_path,
                               send=True, opener=opener, sender=sender)
        return process(load_env(env_path), state_path, recipients_path, env_path,
                       send=False, status=args.status, opener=opener, sender=sender)
    except LockBusy:
        return 0
    except Exception:
        print('Platform request watcher failed.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
