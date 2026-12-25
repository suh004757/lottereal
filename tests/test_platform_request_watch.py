import io
import json
import multiprocessing
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import scripts.platform_request_watch as watch


def snapshot(listings=0, withdrawals=0, fence='2026-12-25T01:00:00.000001Z'):
    return {
        'listing_count': listings,
        'withdrawal_count': withdrawals,
        'fence_at': fence,
        'observed_at': '2026-12-25T01:00:00Z',
    }


def hold_lock(path, ready, release):
    import fcntl
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    with os.fdopen(descriptor, 'a+') as stream:
        fcntl.flock(stream.fileno(), fcntl.LOCK_EX)
        ready.set()
        release.wait(10)


class PlatformRequestWatchTest(unittest.TestCase):
    def test_zero_does_not_send_or_create_state(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            sender = mock.Mock()
            result = watch.process({}, state, send=True, fetcher=lambda *_: snapshot(), sender=sender)
            self.assertEqual(result['listing_count'], 0)
            sender.assert_not_called()
            self.assertFalse(state.exists())

    def test_one_sends_count_and_admin_url_then_consumes_fence(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            sender = mock.Mock(return_value={})
            watch.process({}, state, send=True, fetcher=lambda *_: snapshot(1), sender=sender)
            message = sender.call_args.args[1]
            self.assertEqual(message, f'잠실살이 집 내놓기 새 접수 1건\n{watch.REQUESTS_URL}')
            self.assertEqual(json.loads(state.read_text())['cursor'], snapshot(1)['fence_at'])
            self.assertEqual(state.stat().st_mode & 0o777, 0o600)

    def test_many_combines_only_counts_and_fixed_admin_urls(self):
        message = watch.build_alert(17, 9)
        self.assertEqual(message, '\n'.join([
            '잠실살이 집 내놓기 새 접수 17건', watch.REQUESTS_URL,
            '잠실살이 회원 탈퇴 요청 9건', watch.MEMBERS_URL,
        ]))

    def test_failed_send_is_retried_from_same_cursor(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            cursors = []
            def fetcher(_values, cursor):
                cursors.append(cursor)
                return snapshot(3, 2)
            with self.assertRaises(RuntimeError):
                watch.process({}, state, send=True, fetcher=fetcher, sender=mock.Mock(side_effect=RuntimeError('failed')))
            self.assertFalse(state.exists())
            sender = mock.Mock(return_value={})
            watch.process({}, state, send=True, fetcher=fetcher, sender=sender)
            self.assertEqual(cursors, [watch.INITIAL_CURSOR, watch.INITIAL_CURSOR])
            sender.assert_called_once()

    def test_dry_run_never_sends_or_consumes(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            sender = mock.Mock()
            result = watch.process({}, state, send=False, fetcher=lambda *_: snapshot(8, 4), sender=sender)
            self.assertEqual((result['listing_count'], result['withdrawal_count']), (8, 4))
            sender.assert_not_called()
            self.assertFalse(state.exists())

    def test_corrupt_state_fails_closed_before_fetch_or_send(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            original = '{broken customer@example.com 010-1234-5678'
            state.write_text(original, encoding='utf-8')
            fetcher, sender = mock.Mock(), mock.Mock()
            with self.assertRaises(watch.InvalidState):
                watch.process({}, state, send=True, fetcher=fetcher, sender=sender)
            fetcher.assert_not_called()
            sender.assert_not_called()
            self.assertEqual(state.read_text(encoding='utf-8'), original)

    def test_privacy_no_source_values_enter_message_state_or_dry_run_output(self):
        private = ('홍길동', '010-1234-5678', 'customer@example.com', 'request-id-private')
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            sender = mock.Mock(return_value={})
            watch.process({}, state, send=True, fetcher=lambda *_: snapshot(5, 6), sender=sender)
            combined = sender.call_args.args[1] + state.read_text(encoding='utf-8')
            for value in private:
                self.assertNotIn(value, combined)
            self.assertEqual(set(json.loads(state.read_text())), {'version', 'cursor'})

    def test_atomic_state_fsyncs_file_and_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            real_fsync = os.fsync
            calls = []
            def fsync(fd):
                calls.append(fd)
                return real_fsync(fd)
            with mock.patch.object(watch.os, 'fsync', side_effect=fsync):
                watch.write_state(state, {'version': 1, 'cursor': '2026-12-25T01:00:00Z'})
            self.assertGreaterEqual(len(calls), 2)
            self.assertEqual(state.stat().st_mode & 0o777, 0o600)

    def test_concurrent_run_exits_without_fetch_or_send(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            lock = state.with_suffix('.json.lock')
            ready = multiprocessing.Event()
            release = multiprocessing.Event()
            process = multiprocessing.Process(target=hold_lock, args=(lock, ready, release))
            process.start()
            self.assertTrue(ready.wait(5))
            try:
                with (
                    mock.patch.dict(os.environ, {
                        'LOTTEREAL_PLATFORM_REQUEST_WATCH_STATE': str(state),
                        'LOTTEREAL_ENV': str(Path(directory) / 'missing.env'),
                    }),
                    mock.patch.object(watch, 'load_env') as load_env,
                ):
                    self.assertEqual(watch.main(['--send']), 0)
                    load_env.assert_not_called()
            finally:
                release.set()
                process.join(5)
            self.assertEqual(lock.stat().st_mode & 0o777, 0o600)

    def test_fetch_rejects_extra_fields_and_never_logs_response(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *_): return False
            def read(self, *_): return b''
        response = Response()
        response.read = mock.Mock(return_value=json.dumps([{
            **snapshot(1), 'private_id': 'secret-id'
        }]).encode())
        with self.assertRaises(RuntimeError):
            watch.fetch_counts({'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_SERVICE_ROLE_KEY': 'secret'}, watch.INITIAL_CURSOR, opener=lambda *_args, **_kwargs: response)

    def test_fetch_normalizes_postgrest_utc_offset_for_private_state(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *_): return False
            def read(self, *_):
                return json.dumps([{
                    'listing_count': 1,
                    'withdrawal_count': 0,
                    'fence_at': '2026-12-25T01:00:00.000001+00:00',
                    'observed_at': '2026-12-25T01:00:00+00:00',
                }]).encode()
        result = watch.fetch_counts(
            {'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_SERVICE_ROLE_KEY': 'secret'},
            watch.INITIAL_CURSOR,
            opener=lambda *_args, **_kwargs: Response(),
        )
        self.assertEqual(result['fence_at'], '2026-12-25T01:00:00.000001Z')

    def test_cli_failure_is_fixed_and_private(self):
        script = Path(__file__).parents[1] / 'scripts' / 'platform_request_watch.py'
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            state.write_text('{private 010-9999-8888', encoding='utf-8')
            result = subprocess.run(
                [sys.executable, str(script), '--send'],
                env={**os.environ, 'LOTTEREAL_PLATFORM_REQUEST_WATCH_STATE': str(state)},
                capture_output=True, text=True, check=False,
            )
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, '')
        self.assertEqual(result.stderr, 'Platform request watcher failed.\n')


if __name__ == '__main__':
    unittest.main()
