#!/usr/bin/env python3
"""Private platform request watcher; dry-run unless --send is explicit."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import TypedDict
from urllib.error import HTTPError
from urllib.request import Request, urlopen

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from lottereal_supabase import load_env
from platform_request_content import TITLES, render_counts, render_detail
from platform_request_kakao import (
    DAY, WEEK, DEFAULT_RECIPIENTS_PATH, PREFIX, ChangedRecipient, InvalidGrant,
    InvalidRecipients, LockBusy, Recipient, env_owner, file_lock, read_recipients, refresh,
    remaining_seconds, save_refresh, send_message, valid_epoch, valid_label, write_private_json,
)

DEFAULT_ENV_PATH = Path('/opt/data/.env')
DEFAULT_STATE_PATH = Path('/opt/data/state/lottereal/platform-request-watch.json')
DEFAULT_INTRO_STATE_PATH = Path('/opt/data/state/lottereal/platform-match-intro-watch.json')
INITIAL_CURSOR = '1970-01-01T00:00:00Z'
STATE_VERSION = 2
REQUESTS_URL = 'https://lottes.co.kr/admin/dashboard.html#pf-requests'
MEMBERS_URL = 'https://lottes.co.kr/admin/dashboard.html'
RECIPIENTS_URL = 'https://lottes.co.kr/admin/alert-recipients.html'
CONTENT_SINCE = 'LOTTEREAL_KAKAO_CONTENT_SINCE'
INTRO_ENABLED = 'PLATFORM_REQUEST_MATCH_INTRO_ENABLED'
INTRO_URL = 'https://lottes.co.kr/admin/dashboard.html#match-intros'
FEEDBACK_URL = 'https://lottes.co.kr/admin/dashboard.html#site-feedback'
INTRO_KINDS = ('seeks', 'listings', 'requests', 'states')
INTRO_PAGE_SIZE = 50
INTRO_ADAPTER = SCRIPT_DIR / 'platform_match_intro_adapter.mjs'
COMPLEXES_PATH = SCRIPT_DIR.parent / 'public' / 'jamsilsari' / 'data' / 'complexes.json'


def _watch_rpc(values, name, payload, opener):
    base = values.get('SUPABASE_URL', '').rstrip('/')
    key = values.get('SUPABASE_SECRET_KEY') or values.get('SUPABASE_SERVICE_ROLE_KEY')
    if not base.startswith(('https://', 'http://127.0.0.1:', 'http://localhost:')) or not key:
        raise RuntimeError('Supabase service configuration unavailable')
    request = Request(f'{base}/rest/v1/rpc/{name}', data=json.dumps(payload).encode('ascii'),
                      headers={'apikey': key, 'Authorization': f'Bearer {key}',
                               'Content-Type': 'application/json', 'Accept': 'application/json'})
    with opener(request, timeout=30) as response:
        return json.load(response)


def _connections(values, opener, *, required):
    try:
        rows = _watch_rpc(values, 'alert_watch_connections', {}, opener)
    except HTTPError as exc:
        with exc:
            if exc.code == 404 and not required and json.load(exc).get('code') == 'PGRST202':
                return None  # 043-only installation (or a completed 047 rollback).
        raise
    if not isinstance(rows, list):
        raise ValueError('invalid connection response')
    result = {}
    for row in rows:
        label = row['label']
        if not valid_label(label) or label in result:
            raise ValueError('invalid connection label')
        connected = row['connected_at']
        result[label] = None if label == 'owner' and connected is None else _timestamp(_parse_timestamp(connected))
    return result


def _fetch_batch(values, cursor, cutoff, label, opener):
    payload = {'p_since': cursor, 'p_content_since': cutoff, 'p_label': label}
    try:
        body = _watch_rpc(values, 'pf_request_watch_batch_078', payload, opener)
    except HTTPError as exc:
        with exc:
            if exc.code != 404 or json.load(exc).get('code') != 'PGRST202':
                raise
        body = _watch_rpc(values, 'pf_request_watch_batch', payload, opener)
    counts, details = body['counts'], body['details']
    fence = _parse_timestamp(body['fence_at'])
    last = _parse_timestamp(cursor)
    if (not isinstance(counts, dict) or not set(TITLES) - {'seek_request', 'office_join_request'} <= counts.keys() <= TITLES.keys()
            or any(type(n) is not int or n < 0 for n in counts.values())
            or not isinstance(details, list) or len(details) > 3 or fence < last
            or (fence == last and (details or any(counts.values())))):
        raise ValueError('invalid alert batch')
    rendered = []
    for row in details:
        stamp = _parse_timestamp(row['event_at'])
        if not cutoff or not max(last, _parse_timestamp(cutoff)) < stamp <= fence:
            raise ValueError('invalid alert event stamp')
        last = stamp
        rendered.append((_timestamp(stamp), *render_detail(row)))
    return _timestamp(fence), rendered, counts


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


def _validate_intro_state(payload: object) -> dict:
    if (not isinstance(payload, dict) or set(payload) != {'version', 'recipients'}
            or payload['version'] != 1 or not isinstance(payload['recipients'], dict)):
        raise InvalidState('invalid match intro state')
    for label, digests in payload['recipients'].items():
        if (not valid_label(label) or not isinstance(digests, list)
                or len(digests) != len(set(digests))
                or any(not isinstance(item, str) or not re.fullmatch(r'[0-9a-f]{64}', item)
                       for item in digests)):
            raise InvalidState('invalid match intro recipient state')
    return payload


def _load_intro_state(path: Path) -> dict:
    try:
        payload = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {'version': 1, 'recipients': {}}
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise InvalidState('unreadable match intro state') from exc
    return _validate_intro_state(payload)


def _write_intro_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    write_private_json(path, _validate_intro_state(state))


def _fetch_intro_rows(values: dict[str, str], *, opener=urlopen) -> dict[str, list[dict]]:
    result = {}
    for kind in INTRO_KINDS:
        rows = []
        for offset in range(0, 1_000_000, INTRO_PAGE_SIZE):
            page = _watch_rpc(values, 'pf_match_intro_watch_page',
                              {'p_kind': kind, 'p_offset': offset}, opener)
            if (not isinstance(page, list) or len(page) > INTRO_PAGE_SIZE
                    or any(not isinstance(row, dict) for row in page)):
                raise ValueError('invalid match intro page')
            rows.extend(page)
            if len(page) < INTRO_PAGE_SIZE:
                break
        else:
            raise ValueError('match intro page limit exceeded')
        result[kind] = rows
    return result


def _intro_candidates(rows: dict[str, list[dict]], *, now: int,
                      runner=subprocess.run) -> list[dict]:
    complexes = json.loads(COMPLEXES_PATH.read_text(encoding='utf-8'))
    payload = {**rows, 'complexes': complexes.get('complexes'), 'now': now * 1000}
    completed = runner(
        ['node', str(INTRO_ADAPTER)], input=json.dumps(payload, ensure_ascii=False),
        capture_output=True, text=True, timeout=30, check=False,
    )
    if completed.returncode != 0 or completed.stderr:
        raise RuntimeError('match intro adapter failed')
    try:
        candidates = json.loads(completed.stdout)
    except (TypeError, json.JSONDecodeError) as exc:
        raise RuntimeError('invalid match intro adapter output') from exc
    if not isinstance(candidates, list):
        raise RuntimeError('invalid match intro candidates')
    required = {'seekId', 'source', 'targetId', 'priceKey', 'transaction', 'place', 'price'}
    for item in candidates:
        if (not isinstance(item, dict) or set(item) != required
                or item['source'] not in {'listing', 'request'}
                or any(not isinstance(item[key], str) or not item[key]
                       for key in required - {'source'})
                or item['transaction'] not in {'매매', '전세', '월세', '단기임대'}):
            raise RuntimeError('invalid match intro candidate')
    return candidates


def _intro_digest(item: dict) -> str:
    identity = [item['seekId'], item['source'], item['targetId'], item['priceKey']]
    return hashlib.sha256(json.dumps(identity, ensure_ascii=True, separators=(',', ':')).encode()).hexdigest()


def _intro_message(items: list[dict]) -> str:
    groups: dict[tuple[str, str, str], int] = {}
    for item in items:
        key = (item['transaction'], item['place'], item['price'])
        groups[key] = groups.get(key, 0) + 1
    lines = [f'소개 후보 {len(items)}건']
    shown = 0
    for (transaction, place, price), count in sorted(groups.items()):
        detail = f'{transaction} {place} / {price} {count}건'
        remaining = len(items) - shown - count
        tail = [f'외 {remaining}건', INTRO_URL] if remaining else [INTRO_URL]
        if len('\n'.join([*lines, detail, *tail]).encode('utf-16-le')) > 400:
            break
        lines.append(detail)
        shown += count
    if shown < len(items):
        lines.append(f'외 {len(items) - shown}건')
    return '\n'.join([*lines, INTRO_URL])


def _deliver_match_intros(values, state_path, recipients, entries, now, opener,
                          deliver, *, runner=subprocess.run, candidate_loader=None) -> bool:
    """Send at most one grouped intro per recipient; return whether any step failed."""
    if values.get(INTRO_ENABLED) != '1':
        return False
    try:
        candidates = (candidate_loader() if candidate_loader else
                      _intro_candidates(_fetch_intro_rows(values, opener=opener), now=now, runner=runner))
        if not candidates:
            return False
        intro_state = _load_intro_state(state_path)
        failed = False
        for label, recipient in recipients.items():
            if _health(entries[label], remaining_seconds(recipient, now)) in {'expired', 'disconnected'}:
                continue
            seen = set(intro_state['recipients'].get(label, []))
            fresh = []
            for item in candidates:
                digest = _intro_digest(item)
                if digest not in seen:
                    fresh.append((item, digest))
                    seen.add(digest)
            if not fresh:
                continue
            message = _intro_message([item for item, _digest in fresh])
            # Reserve before the network attempt. A timeout after remote acceptance is
            # ambiguous, so replaying would violate the required at-most-once policy.
            intro_state['recipients'].setdefault(label, []).extend(digest for _item, digest in fresh)
            _write_intro_state(state_path, intro_state)
            if not deliver(label, message, INTRO_URL):
                failed = True
        return failed
    except Exception:
        print('Match intro watcher failed.', file=sys.stderr)
        return True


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
    return (f'카카오 알림 연결이 끊겼거나 곧 끊기는 사람이 {len(labels)}명 있습니다.\n'
            "관리자 화면의 '카카오 알림 받는 사람'에서 다시 연결해 주세요.")


def _deliver_feedback(values, path, recipients, entries, now, opener, deliver):
    """Count-only delivery with its own checkpoint, independent of the existing alerts."""
    try:
        try:
            cursors = json.loads(path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            cursors = {}
        if not isinstance(cursors, dict):
            raise ValueError('invalid feedback cursors')
        failed = False
        for label, recipient in recipients.items():
            if _health(entries[label], remaining_seconds(recipient, now)) in {'expired','disconnected'}:
                continue
            since = cursors.get(label, INITIAL_CURSOR)
            baseline = _timestamp(datetime.fromtimestamp(recipient['obtained_at'] or 0, timezone.utc))
            # An existing connection keeps its feedback checkpoint after token refresh.
            if label not in cursors and label != 'owner':
                since = baseline
            try:
                row = _watch_rpc(values,'pf_feedback_watch_count',{'p_since':since},opener)
            except HTTPError as exc:
                with exc:
                    if exc.code == 404:
                        return failed  # Migration not installed or rolled back.
                raise
            count, fence = row['count'], row['fence_at']
            if type(count) is not int or count < 0 or _parse_timestamp(fence) < _parse_timestamp(since):
                raise ValueError('invalid feedback count')
            if count and not deliver(label,f'사이트 의견 {count}건\n{FEEDBACK_URL}',FEEDBACK_URL):
                failed = True
                continue
            cursors[label] = _timestamp(_parse_timestamp(fence))
            write_private_json(path,cursors)
        return failed
    except Exception:
        print('사이트 의견 카카오 알림을 확인하지 못했습니다.',file=sys.stderr)
        return True


def process(values: dict[str, str], state_path: Path, recipients_path: Path, env_path: Path, *,
            send: bool, status: bool = False, now: int | None = None, opener=urlopen,
            sender=send_message, phone_loader=None) -> int:
    now = int(time.time()) if now is None else now
    if send:
        from platform_phone_alert import PhoneRun
        cached_candidates = None

        def candidates():
            nonlocal cached_candidates
            if cached_candidates is None:
                cached_candidates = _intro_candidates(_fetch_intro_rows(values, opener=opener), now=now)
            return cached_candidates

        phone = PhoneRun(lambda name, params: _watch_rpc(values, name, params, opener), phone_loader)
        phone.claim((lambda: [_intro_digest(item) for item in candidates()])
                    if values.get(INTRO_ENABLED) == '1' else None)
        try:
            return _process_kakao(values, state_path, recipients_path, env_path, send, status,
                                  now, opener, sender, phone, candidates)
        finally:
            phone.deliver()
    return _process_kakao(values, state_path, recipients_path, env_path, send, status,
                          now, opener, sender, None, None)


def _process_kakao(values, state_path, recipients_path, env_path, send, status, now,
                   opener, sender, phone, candidates):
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
            if _connections(values, opener, required=False) is None:
                snapshot = fetch_counts(values, cursor, opener=opener)
                message = build_alert(snapshot['listing_count'], snapshot['withdrawal_count'])
            else:
                _, _, counts = _fetch_batch(values, cursor, None, next(iter(entries)), opener)
                message, _ = render_counts(counts)
            if message:
                print(message)
        return 0
    if not recipients and not from_file:
        raise RuntimeError('Kakao owner configuration unavailable')
    return _deliver(values, state_path, recipients_path, env_path, now, previous,
                    recipients, entries, from_file, opener, sender, phone, candidates)


def _health(entry: RecipientState, remaining: int | None) -> str:
    if entry['disconnected']:
        return 'disconnected'
    if remaining is None:
        return 'expiry_unknown'
    if remaining <= 0:
        return 'expired'
    return 'expiring' if remaining <= WEEK else 'connected'


def _deliver(values, state_path, recipients_path, env_path, now, previous, recipients,
             entries, from_file, opener, sender, phone=None, candidates=None) -> int:
    cutoff = values.get(CONTENT_SINCE, '').strip() or None
    if cutoff:
        cutoff = _timestamp(_parse_timestamp(cutoff))
    connections = _connections(values, opener, required=bool(cutoff))
    # A local credential can outlive a stop/reconnect request in the owner UI.
    # The legacy owner entry remains eligible for counts only if not registered.
    if connections is not None:
        recipients = {label: item for label, item in recipients.items()
                      if connections.get(label) or (label == 'owner' and label not in connections)}
    state = {'version': STATE_VERSION, 'recipients': entries}

    def checkpoint():
        write_state(state_path, state)

    if previous != state:
        checkpoint()

    access: dict[str, str | None] = {}
    snapshots: dict[str, CountSnapshot | None] = {}
    failed = False

    def sync_disconnect(label):
        nonlocal failed
        if not connections or not connections.get(label):
            return
        try:
            if from_file:
                latest = read_recipients(recipients_path)
                if (latest or {}).get(label) != recipients.get(label):
                    return
            _watch_rpc(values, 'alert_watch_disconnect',
                       {'p_label': label, 'p_connected_at': connections[label]}, opener)
        except Exception:
            failed = True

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

    def deliver(label, message, destination, *, detail=False):
        succeeded = deliver_kakao(label, message, destination, detail=detail)
        if phone and (destination == MEMBERS_URL or destination.startswith(MEMBERS_URL + '#')):
            phone.note_kakao(label, destination == INTRO_URL, succeeded)
        return succeeded

    def deliver_kakao(label, message, destination, *, detail=False):
        access_token = get_access(label)
        if access_token is None:
            return False
        try:
            if connections and connections.get(label):
                # Confirm the same connection generation before releasing an alert.
                current = _connections(values, opener, required=True)
                if not current or current.get(label) != connections[label]:
                    return False
            if detail:
                sender(access_token, message, destination, opener=opener, button_title='요청 열기')
            else:
                sender(access_token, message, destination, opener=opener)
        except Exception:
            return False
        return True

    for label in sorted(set(connections or {}) - set(recipients)):
        sync_disconnect(label)
    for label, recipient in recipients.items():
        entry = entries[label]
        if _health(entry, remaining_seconds(recipient, now)) in {'expired', 'disconnected'}:
            sync_disconnect(label)
            continue
        owner_unsynced = (label == 'owner' and from_file
                          and values.get(PREFIX + 'REFRESH_TOKEN') != recipient['refresh_token'])
        if not entry['checked_at'] or now - entry['checked_at'] >= WEEK or owner_unsynced:
            get_access(label)
        if entry['disconnected']:
            sync_disconnect(label)
            continue
        cursor = entry['cursor']
        if connections is not None:
            try:
                recipient_cutoff = cutoff if label in connections else None
                fence, batch, counts = _fetch_batch(values, cursor, recipient_cutoff, label, opener)
                for event_at, message, destination in batch:
                    if not deliver(label, message, destination, detail=True):
                        failed = True
                        break
                    entry['cursor'] = event_at
                    checkpoint()
                else:
                    message, destination = render_counts(counts, overflow=bool(batch))
                    if message and not deliver(label, message, destination):
                        failed = True
                    else:
                        entry['cursor'] = fence
                        checkpoint()
            except Exception:
                failed = True
            if entry['disconnected']:
                sync_disconnect(label)
            continue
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

    configured_intro_state = os.environ.get('LOTTEREAL_PLATFORM_MATCH_INTRO_STATE')
    intro_state_path = (Path(configured_intro_state) if configured_intro_state else
                        DEFAULT_INTRO_STATE_PATH if state_path == DEFAULT_STATE_PATH else
                        state_path.with_name('platform-match-intro-watch.json'))
    if _deliver_match_intros(values, intro_state_path, recipients, entries, now, opener, deliver,
                             candidate_loader=candidates):
        failed = True
    if _deliver_feedback(values,state_path.with_name('platform-feedback-watch.json'),recipients,
                         entries,now,opener,deliver_kakao):
        failed = True

    def affected_labels():
        return {label for label, recipient in recipients.items()
                if _health(entries[label], remaining_seconds(recipient, now))
                in {'disconnected', 'expired', 'expiring'}}

    affected = affected_labels()
    if affected:
        candidates = []
        for label in recipients:
            entry = entries[label]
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
            elif deliver(label, _warning(others), RECIPIENTS_URL):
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
    mode.add_argument('--send', action='store_true', help='refresh connections and send Kakao alerts')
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
