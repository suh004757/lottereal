#!/usr/bin/env python3
"""Consume one-use Kakao connections. No IO in the default dry-run."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import time
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

if __package__:
    from .lottereal_supabase import load_env
else:
    from lottereal_supabase import load_env

DIRECTORY = Path('/opt/data/private/lottereal-kakao')
REDIRECT_URI = 'https://lottes.co.kr/admin/alert-connect.html'
LABEL = re.compile(r'[a-z0-9_]{1,20}', re.ASCII)
FORM = 'application/x-www-form-urlencoded;charset=utf-8'


class ConnectionError(RuntimeError):
    """A local contract or remote response failed validation."""


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _valid_token(token):
    return isinstance(token, str) and 0 < len(token) <= 4096 and all(33 <= ord(c) <= 126 for c in token)


def _valid_record(record):
    return (
        isinstance(record, dict) and set(record) == {'refresh_token', 'obtained_at', 'expires_in'}
        and _valid_token(record['refresh_token'])
        and type(record['obtained_at']) is int and record['obtained_at'] >= 0
        and type(record['expires_in']) is int and record['expires_in'] > 0
    )


@contextmanager
def _lock(path, *, nonblocking=False):
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        mode = os.fstat(fd).st_mode
        if not stat.S_ISREG(mode) or stat.S_IMODE(mode) != 0o600:
            raise ConnectionError('unsafe lock file')
        fcntl.flock(fd, fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblocking else 0))
        yield
    finally:
        os.close(fd)


class RecipientStore:
    def __init__(self, directory):
        self.directory = directory
        self.file = directory / 'recipients.json'

    def ensure_directory(self):
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        mode = self.directory.lstat().st_mode
        if not stat.S_ISDIR(mode) or stat.S_IMODE(mode) != 0o700:
            raise ConnectionError('unsafe recipient directory')

    def _read(self):
        try:
            fd = os.open(self.file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            return {}
        with os.fdopen(fd, encoding='utf-8') as source:
            mode = os.fstat(source.fileno()).st_mode
            if not stat.S_ISREG(mode) or stat.S_IMODE(mode) != 0o600:
                raise ConnectionError('unsafe recipient file')
            records = json.load(source)
        if not isinstance(records, dict) or any(not LABEL.fullmatch(key) or not _valid_record(record)
                                                for key, record in records.items()):
            raise ConnectionError('invalid recipient file')
        return records

    def update(self, label, record=None):
        if not LABEL.fullmatch(label) or (record is not None and not _valid_record(record)):
            raise ConnectionError('invalid recipient update')
        self.ensure_directory()
        # The alert watcher rotates tokens under this same lock file.
        with _lock(self.file.with_suffix('.json.lock')):
            records = self._read()
            if record is None:
                if label not in records:
                    return
                del records[label]
            else:
                records[label] = record
            fd, temp = tempfile.mkstemp(prefix='.recipients.', dir=self.directory)
            try:
                with os.fdopen(fd, 'w', encoding='utf-8') as output:
                    os.fchmod(output.fileno(), 0o600)
                    json.dump(records, output, sort_keys=True, separators=(',', ':'))
                    output.write('\n')
                    output.flush()
                    os.fsync(output.fileno())
                os.replace(temp, self.file)
                dir_fd = os.open(self.directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                try:
                    os.fsync(dir_fd)
                finally:
                    os.close(dir_fd)
            finally:
                Path(temp).unlink(missing_ok=True)


class Api:
    def __init__(self, values, *, opener=None, kakao_required=True):
        self.open = opener or build_opener(NoRedirects()).open
        self.base = values.get('SUPABASE_URL', '').rstrip('/')
        base = urlsplit(self.base)
        service = values.get('SUPABASE_SECRET_KEY') or values.get('SUPABASE_SERVICE_ROLE_KEY')
        if (base.scheme != 'https' or not base.hostname or base.username is not None or base.path
                or base.query or base.fragment or not _valid_token(service)):
            raise ConnectionError('service configuration unavailable')
        self.service_headers = {'apikey': service}
        if not service.startswith('sb_secret_'):
            self.service_headers['Authorization'] = f'Bearer {service}'
        self.client = values.get('LOTTEREAL_KAKAO_REST_API_KEY')
        self.secret = values.get('LOTTEREAL_KAKAO_CLIENT_SECRET') or values.get('LOTTEREAL_KAKAO_CLIENT_Login_SECRET')
        if kakao_required and not (_valid_token(self.client) and _valid_token(self.secret)):
            raise ConnectionError('Kakao configuration unavailable')

    def _post(self, url, data, headers, encoding='application/json'):
        request = Request(url, data=data, method='POST', headers={
            **headers, 'Content-Type': encoding, 'Accept': 'application/json',
        })
        with self.open(request, timeout=12) as response:
            if not 200 <= response.status < 300:
                raise ConnectionError('request rejected')
            return json.loads(response.read(65537))

    def rpc(self, name, **args):
        return self._post(f'{self.base}/rest/v1/rpc/{name}', json.dumps(args).encode(), self.service_headers)

    def exchange(self, code):
        token = self._post('https://kauth.kakao.com/oauth/token', urlencode({
            'grant_type': 'authorization_code', 'client_id': self.client,
            'client_secret': self.secret, 'redirect_uri': REDIRECT_URI, 'code': code,
        }).encode(), {}, FORM)
        if not isinstance(token, dict) or not _valid_token(token.get('access_token')):
            raise ConnectionError('invalid token response')
        scope = token.get('scope')
        if not isinstance(scope, str) or 'talk_message' not in scope.split():
            raise ConnectionError('Kakao message consent missing')
        record = {'refresh_token': token.get('refresh_token'), 'obtained_at': int(time.time()),
                  'expires_in': token.get('refresh_token_expires_in')}
        if not _valid_record(record):
            raise ConnectionError('invalid refresh response')
        return token['access_token'], record

    def send_test(self, access):
        template = {
            'object_type': 'text', 'text': '카카오톡 알림이 연결됐습니다. 잠실살이에 새 접수가 들어오면 이렇게 알려 드립니다.',
            'link': {'web_url': 'https://lottes.co.kr/', 'mobile_web_url': 'https://lottes.co.kr/'},
            'button_title': '잠실살이 열기',
        }
        result = self._post('https://kapi.kakao.com/v2/api/talk/memo/default/send', urlencode({
            'template_object': json.dumps(template, ensure_ascii=False),
        }).encode(), {'Authorization': f'Bearer {access}'}, FORM)
        if not isinstance(result, dict) or type(result.get('result_code')) is not int or result['result_code'] != 0:
            raise ConnectionError('test message not accepted')


def process(api, store, *, warn=lambda msg: print(msg, file=sys.stderr), clock=time.monotonic):
    failures = 0
    deadline = clock() + 55  # Let the next minute's invocation pick up any backlog.
    while clock() < deadline:
        job = api.rpc('alert_next')  # Also purges expired codes before claiming.
        if job is None:
            break
        if not isinstance(job, dict) or set(job) != {'label', 'generation', 'action', 'code'}:
            raise ConnectionError('invalid job response')
        label, generation, action, code = (job[key] for key in ('label', 'generation', 'action', 'code'))
        if (not isinstance(label, str) or not LABEL.fullmatch(label)
                or not isinstance(generation, str) or str(UUID(generation)) != generation
                or action not in ('connect', 'remove')):
            raise ConnectionError('invalid job fields')
        saved = False
        success = False
        try:
            if action == 'connect':
                if not isinstance(code, str) or not 0 < len(code) <= 2048:
                    raise ConnectionError('invalid authorization code')
                access, record = api.exchange(code)
                # Set before the write: an fsync error after replace is ambiguous.
                saved = True
                store.update(label, record)
                api.send_test(access)
            else:
                store.update(label)
            success = True
        except Exception:
            failures += 1
            warn('Kakao connection or removal failed.')
        accepted = False
        try:
            accepted = api.rpc('alert_finish', p_label=label, p_generation=generation,
                               p_action=action, p_success=success) is True
        except Exception:
            failures += 1
            warn('Kakao job state could not be recorded.')
        if saved and not (success and accepted):
            try:
                store.update(label)
            except Exception:
                failures += 1
                warn('Kakao recipient cleanup failed.')
    return failures


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--run', action='store_true', help='Enable writes and remote calls')
    parser.add_argument('--cleanup-only', action='store_true', help='With --run, purge expired DB codes only')
    args = parser.parse_args(argv)
    if not args.run:
        print('Dry run: no files or APIs accessed.')
        return 0
    try:
        values = load_env(Path(os.environ.get('LOTTEREAL_ENV', '/opt/data/.env')))
        api = Api(values, kakao_required=not args.cleanup_only)
        if args.cleanup_only:
            api.rpc('alert_cleanup')
            return 0
        store = RecipientStore(DIRECTORY)
        store.ensure_directory()
        try:
            with _lock(DIRECTORY / '.connect-worker.lock', nonblocking=True):
                return int(process(api, store) != 0)
        except BlockingIOError:
            print('Kakao connection worker already running.')
            return 0
    except Exception:
        print('Kakao connection worker failed; details withheld.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
