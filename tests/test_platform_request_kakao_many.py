from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
import io
import json
import multiprocessing
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import parse_qs

import scripts.platform_request_watch as watch
from platform_request_kakao import file_lock, write_private_json

NOW = 1798164000
P = watch.PREFIX
PRIVATE = 'synthetic-private-value'


def stamp(epoch):
    return watch._timestamp(datetime.fromtimestamp(epoch, timezone.utc))


def record(label, obtained=NOW - 10, duration=60 * watch.DAY):
    return {'refresh_token': f'fake-refresh-{label}', 'obtained_at': obtained, 'expires_in': duration}


class Response(io.BytesIO):
    status = 200

    def __init__(self, body):
        super().__init__(json.dumps(body).encode())


class FakeNetwork:
    def __init__(self):
        self.now = NOW
        self.events = []
        self.refreshes = []
        self.cursors = []
        self.messages = []
        self.denied = set()
        self.fail_send = set()
        self.rotations = {}
        self.on_refresh = None
        self.on_send = None

    def __call__(self, request, *, timeout):
        if request.full_url.endswith(('/rpc/alert_watch_connections','/rpc/pf_feedback_watch_count','/rpc/pf_phone_claim_feedback')):
            raise HTTPError(request.full_url, 404, 'RPC unavailable', {}, Response({'code': 'PGRST202'}))
        if request.full_url == 'https://example.test/rest/v1/rpc/pf_request_watch_counts':
            cursor = json.loads(request.data)['since']
            self.cursors.append(cursor)
            counts = [kind for t, kind in self.events if watch._parse_timestamp(cursor).timestamp() < t <= self.now]
            return Response([{'listing_count': counts.count('listing'), 'withdrawal_count': counts.count('withdrawal'),
                              'observed_at': stamp(self.now), 'fence_at': stamp(self.now)}])
        if request.full_url == 'https://kauth.kakao.com/oauth/token':
            token = parse_qs(request.data.decode())['refresh_token'][0]
            label = token.removeprefix('fake-refresh-')
            self.refreshes.append(label)
            if self.on_refresh:
                self.on_refresh(label)
            if label in self.denied:
                raise HTTPError(request.full_url, 400, PRIVATE, {}, Response({'error': 'invalid_grant', 'description': PRIVATE}))
            return Response({'access_token': f'fake-access-{label}', 'expires_in': 21600, **self.rotations.get(label, {})})
        if request.full_url == 'https://kapi.kakao.com/v2/api/talk/memo/default/send':
            label = request.get_header('Authorization').removeprefix('Bearer fake-access-')
            template = json.loads(parse_qs(request.data.decode())['template_object'][0])
            self.messages.append((label, template))
            if self.on_send:
                self.on_send(label)
            if label in self.fail_send:
                raise OSError(PRIVATE)
            return Response({'result_code': 0})
        raise AssertionError('unexpected fake request')


class ManyRecipientsTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.roster = self.root / 'recipients.json'
        self.state = self.root / 'state.json'
        self.env = self.root / '.env.test'
        self.values = {'SUPABASE_URL': 'https://example.test', 'SUPABASE_SECRET_KEY': 'fake-rpc-key',
                       P + 'REST_API_KEY': 'fake-app-key', P + 'CLIENT_SECRET': 'fake-client-key',
                       P + 'REFRESH_TOKEN': 'fake-refresh-owner'}
        self.env.write_text(''.join(f'{k}={v}\n' for k, v in self.values.items()))
        self.net = FakeNetwork()

    def connect(self, **entries):
        with file_lock(self.roster.with_suffix('.json.lock')):
            write_private_json(self.roster, entries)

    def run_watch(self, **kwargs):
        return watch.process(watch.load_env(self.env, include_process=False), self.state, self.roster, self.env,
                             send=kwargs.pop('send', True), now=self.net.now, opener=self.net, **kwargs)

    def state_entries(self):
        return json.loads(self.state.read_text())['recipients']

    def labels(self):
        return [label for label, _ in self.net.messages]

    def cli(self, args):
        with mock.patch.dict(os.environ, {'LOTTEREAL_ENV': str(self.env),
                                         'LOTTEREAL_PLATFORM_REQUEST_WATCH_RECIPIENTS': str(self.roster),
                                         'LOTTEREAL_PLATFORM_REQUEST_WATCH_STATE': str(self.state)}, clear=True):
            return watch.main(args, opener=self.net)

    def test_everyone_gets_one_count_only_alert_and_admin_button(self):
        self.connect(owner=record('owner'), staff=record('staff'))
        self.net.events = [(NOW - 1, 'listing'), (NOW - 2, 'withdrawal')]
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['owner', 'staff'])
        for _, message in self.net.messages:
            self.assertEqual(message['text'], f'잠실살이 집 내놓기 새 접수 1건\n{watch.REQUESTS_URL}\n'
                                              f'잠실살이 회원 탈퇴 요청 1건\n{watch.MEMBERS_URL}')
            self.assertEqual(message['link'], dict(web_url=watch.REQUESTS_URL, mobile_web_url=watch.REQUESTS_URL))
        self.assertEqual(self.state.stat().st_mode & 0o777, 0o600)
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['owner', 'staff'])
        self.assertEqual(self.net.refreshes, ['owner', 'staff'])

    def test_failure_does_not_block_later_recipient_and_only_failure_retries(self):
        self.connect(first=record('first'), last=record('last'))
        self.net.events = [(NOW - 1, 'withdrawal')]
        self.net.fail_send = {'first'}
        errors = io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(self.run_watch(), 1)
        self.assertEqual(self.labels(), ['first', 'last'])
        self.assertEqual(self.net.messages[1][1]['link']['web_url'], watch.MEMBERS_URL)
        self.assertEqual(self.state_entries()['first']['cursor'], stamp(NOW - 10))
        self.assertEqual(self.state_entries()['last']['cursor'], stamp(NOW))
        self.net.fail_send.clear()
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['first', 'last', 'first'])
        self.assertNotIn(PRIVATE, errors.getvalue())

    def test_death_immediately_after_remote_acceptance_replays_only_ambiguous_recipient(self):
        self.connect(first=record('first'), last=record('last'))
        self.net.events = [(NOW - 5, 'listing')]
        accepted = self.root / 'fake-accepted'

        def fake_sender(access, *_args, **_kwargs):
            label = access.removeprefix('fake-access-')
            with accepted.open('a') as log:
                log.write(label + '\n')
                log.flush()
                os.fsync(log.fileno())
            if label == 'last':
                os._exit(93)

        child = multiprocessing.get_context('fork').Process(target=lambda: self.run_watch(sender=fake_sender))
        child.start()
        child.join(5)
        if child.is_alive():
            child.kill()
            child.join()
        self.assertEqual(child.exitcode, 93)
        self.assertEqual(accepted.read_text().splitlines(), ['first', 'last'])
        self.assertEqual(self.state_entries()['first']['cursor'], stamp(NOW))
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['last'])

    def test_new_recipient_skips_old_requests_and_removed_state_is_pruned(self):
        self.connect(old=record('old'))
        self.assertEqual(self.run_watch(), 0)
        self.net.events = [(NOW + 30, 'listing'), (NOW + 70, 'withdrawal')]
        self.connect(old=record('old'), new=record('new', NOW + 60))
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        by_label = {label: message['text'] for label, message in self.net.messages}
        self.assertNotIn('집 내놓기', by_label['new'])
        self.assertIn('집 내놓기', by_label['old'])
        self.assertIn('회원 탈퇴', by_label['new'])
        self.connect()
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.state_entries(), {})

    def test_disconnect_warn_daily_without_retry_and_reconnect_resumes(self):
        self.connect(staff=record('staff'), bad=record('bad'))
        self.net.denied = {'bad'}
        self.net.events = [(NOW - 2, 'listing')]
        self.assertEqual(self.run_watch(), 0)
        self.assertTrue(self.state_entries()['bad']['disconnected'])
        warning = watch._warning(['bad'])
        self.assertIn('1명', warning)
        self.assertNotIn('bad', warning)
        self.assertEqual(self.net.messages[1][1]['text'], warning)
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['staff', 'staff'])
        self.net.now = NOW + watch.DAY
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.net.messages[-1][1]['text'], warning)
        self.assertEqual(self.net.refreshes.count('bad'), 1)
        self.connect(staff=record('staff'), bad=record('new_bad', self.net.now))
        self.net.now += 300
        self.assertEqual(self.run_watch(), 0)
        self.assertFalse(self.state_entries()['bad']['disconnected'])
        self.assertEqual(self.labels()[-1], 'new_bad')

    def test_expiry_warning_and_cli_exit_when_warning_undeliverable(self):
        self.connect(soon=record('soon', NOW - 10, watch.WEEK + 10), staff=record('staff'))
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['staff'])
        self.assertIn('1명', self.net.messages[0][1]['text'])
        self.assertEqual(self.net.messages[0][1]['link']['web_url'], watch.RECIPIENTS_URL)
        self.net.now += watch.DAY
        self.net.fail_send = {'staff'}
        with redirect_stderr(io.StringIO()) as err, mock.patch.object(watch.time, 'time', return_value=self.net.now):
            self.assertEqual(self.cli(['--send']), 1)
        self.assertEqual(err.getvalue(), '카카오 알림 연결 경고를 받을 수 있는 사람이 없습니다.\n')
        self.connect(only=record('only', NOW - watch.WEEK - 1, watch.WEEK))
        with redirect_stderr(io.StringIO()) as err:
            self.assertEqual(self.run_watch(), 1)
        self.assertEqual(len(err.getvalue().splitlines()), 1)
        self.assertNotIn('only', self.net.refreshes)

    def test_idle_weekly_rotation_and_owner_env_mirror(self):
        self.connect(owner=record('owner'), staff=record('staff'))
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.net.messages, [])
        self.assertEqual(json.loads(self.roster.read_text())['owner'], record('owner'))
        self.net.now += watch.WEEK - 1
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.net.refreshes, ['owner', 'staff'])
        self.net.now += 1
        self.net.rotations['owner'] = {'refresh_token': 'fake-refresh-rotated', 'refresh_token_expires_in': 60 * watch.DAY}
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.net.refreshes, ['owner', 'staff', 'owner', 'staff'])
        self.assertEqual(json.loads(self.roster.read_text())['owner'], record('rotated', self.net.now))
        self.assertEqual(self.roster.stat().st_mode & 0o777, 0o600)
        env = watch.load_env(self.env, include_process=False)
        self.assertEqual(env[P + 'REFRESH_TOKEN'], 'fake-refresh-rotated')
        self.assertEqual(env[P + 'REFRESH_OBTAINED_AT'], str(self.net.now))
        self.assertEqual(env[P + 'ACCESS_TOKEN'], 'fake-access-owner')
        self.assertEqual(self.state_entries()['owner']['cursor'], stamp(self.net.now))

    def test_connector_change_during_refresh_never_gets_overwritten(self):
        self.connect(owner=record('owner'), staff=record('staff'))
        self.net.rotations['owner'] = {'refresh_token': 'fake-refresh-discard', 'refresh_token_expires_in': watch.WEEK}
        self.net.on_refresh = lambda label: (self.connect(owner=record('new_owner', NOW - 3), staff=record('staff'),
                                                         newcomer=record('newcomer')) if label == 'owner' else None)
        self.net.events = [(NOW - 2, 'listing')]
        with redirect_stderr(io.StringIO()):
            self.assertEqual(self.run_watch(), 1)
        self.assertEqual(self.labels(), ['staff'])
        self.assertEqual(json.loads(self.roster.read_text())['owner'], record('new_owner', NOW - 3))
        self.assertIn('newcomer', json.loads(self.roster.read_text()))
        self.assertEqual(watch.load_env(self.env, include_process=False)[P + 'REFRESH_TOKEN'], 'fake-refresh-owner')

    def test_rotation_preserves_concurrent_changes_to_other_recipients(self):
        self.connect(staff=record('staff'))
        self.net.rotations['staff'] = {'refresh_token': 'fake-refresh-rotated', 'refresh_token_expires_in': 60 * watch.DAY}
        self.net.on_refresh = lambda _: self.connect(staff=record('staff'), added=record('added'))
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(json.loads(self.roster.read_text()), {'staff': record('rotated', NOW), 'added': record('added')})

    def test_v1_cursor_for_owner_only_and_legacy_fallback(self):
        watch.write_state(self.state, {'version': 1, 'cursor': stamp(NOW - 60)})
        self.net.events = [(NOW - 30, 'listing'), (NOW - 90, 'withdrawal')]
        self.assertEqual(self.run_watch(), 0)
        self.assertFalse(self.roster.exists())
        self.assertEqual(self.labels(), ['owner'])
        self.assertEqual(self.net.cursors, [stamp(NOW - 60)])
        self.assertEqual(set(self.state_entries()), {'owner'})
        self.connect(owner=record('owner'), staff=record('staff'))
        watch.write_state(self.state, {'version': 1, 'cursor': stamp(NOW - 60)})
        self.net.messages.clear()
        self.assertEqual(self.run_watch(), 0)
        self.assertEqual(self.labels(), ['owner'])
        self.assertEqual(set(self.state_entries()), {'owner', 'staff'})

    def test_status_and_dry_run_never_write_or_expose_private_values(self):
        self.connect(staff=record('staff'))
        self.net.events = [(NOW - 2, 'listing')]
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        with mock.patch.object(watch.time, 'time', return_value=NOW), redirect_stdout(io.StringIO()) as out:
            self.assertEqual(self.cli(['--status']), 0)
            self.assertEqual(out.getvalue(), 'staff\t59\tconnected\n')
            self.assertEqual(self.net.cursors, [])
            self.assertEqual(self.cli([]), 0)
        self.assertEqual(out.getvalue().splitlines()[1:], ['잠실살이 집 내놓기 새 접수 1건', watch.REQUESTS_URL])
        self.assertEqual({p.name: p.read_bytes() for p in self.root.iterdir()}, before)
        self.assertEqual(self.net.messages + self.net.refreshes, [])
        self.assertEqual(self.run_watch(), 0)
        state = self.state.read_text()
        for private in (*self.values.values(), record('staff')['refresh_token'], 'fake-access-staff', PRIVATE):
            self.assertNotIn(private, out.getvalue() + state)

    def test_corrupt_or_insecure_roster_fails_closed_even_with_env_owner(self):
        for content in ('{broken ' + PRIVATE, '[]', '{"staff":{},"staff":{}}',
                        json.dumps({'staff\n' + PRIVATE: record('staff')}),
                        json.dumps({'staff': {**record('staff'), 'obtained_at': True}}),
                        json.dumps({'staff': {**record('staff'), 'expires_in': -1}})):
            self.roster.write_text(content)
            self.roster.chmod(0o600)
            with redirect_stderr(io.StringIO()) as err:
                self.assertEqual(self.cli(['--send']), 1)
            self.assertEqual(err.getvalue(), 'Platform request watcher failed.\n')
            self.assertEqual(self.roster.read_text(), content)
        self.roster.write_text('{}')
        self.roster.chmod(0o644)
        with redirect_stderr(io.StringIO()):
            self.assertEqual(self.cli(['--send']), 1)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.net.cursors + self.net.refreshes + self.net.messages, [])
