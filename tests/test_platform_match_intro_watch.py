import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

import scripts.platform_request_watch as watch


NOW = 1_798_329_600
RECIPIENT = {'refresh_token': 'token', 'obtained_at': NOW - 10, 'expires_in': 86400}
ENTRY = {'cursor': watch.INITIAL_CURSOR, 'obtained_at': NOW - 10,
         'checked_at': NOW, 'disconnected': False, 'warned_at': 0}
CANDIDATE = {
    'seekId': 'seek-1', 'source': 'listing', 'targetId': 'listing-1',
    'priceKey': 'jeonse:100000', 'transaction': '전세', 'place': '잠실엘스',
    'price': '보증금 10억',
}


def runner_for(candidates, *, stderr='', returncode=0):
    output = json.dumps(candidates, ensure_ascii=False)
    return mock.Mock(return_value=SimpleNamespace(
        returncode=returncode, stdout=output, stderr=stderr))


class MatchIntroWatchTest(unittest.TestCase):
    def test_default_off_does_not_fetch_run_node_write_or_send(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'intro.json'
            opener, deliver, runner = mock.Mock(), mock.Mock(), mock.Mock()
            failed = watch._deliver_match_intros(
                {}, state, {'staff': RECIPIENT}, {'staff': ENTRY}, NOW,
                opener, deliver, runner=runner,
            )
            self.assertFalse(failed)
            opener.assert_not_called()
            deliver.assert_not_called()
            runner.assert_not_called()
            self.assertFalse(state.exists())

    def test_rpc_pages_every_kind_in_fifties_including_full_last_page(self):
        calls = []

        def rpc(_values, name, payload, _opener):
            calls.append((name, payload.copy()))
            if payload['p_kind'] == 'seeks' and payload['p_offset'] == 0:
                return [{'id': f's-{number}'} for number in range(50)]
            return []

        with mock.patch.object(watch, '_watch_rpc', side_effect=rpc):
            rows = watch._fetch_intro_rows({}, opener=mock.sentinel.opener)
        self.assertEqual(len(rows['seeks']), 50)
        self.assertEqual(rows['listings'], [])
        self.assertEqual([payload for _name, payload in calls], [
            {'p_kind': 'seeks', 'p_offset': 0},
            {'p_kind': 'seeks', 'p_offset': 50},
            {'p_kind': 'listings', 'p_offset': 0},
            {'p_kind': 'requests', 'p_offset': 0},
            {'p_kind': 'states', 'p_offset': 0},
        ])
        self.assertTrue(all(name == 'pf_match_intro_watch_page' for name, _payload in calls))

    def test_groups_once_per_recipient_and_persists_only_opaque_digests(self):
        rows = {kind: [] for kind in watch.INTRO_KINDS}
        deliver = mock.Mock(return_value=True)
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(watch, '_fetch_intro_rows', return_value=rows):
            state = Path(directory) / 'intro.json'
            run = runner_for([CANDIDATE, CANDIDATE])
            args = ({watch.INTRO_ENABLED: '1'}, state,
                    {'first': RECIPIENT, 'second': RECIPIENT},
                    {'first': ENTRY.copy(), 'second': ENTRY.copy()}, NOW,
                    mock.sentinel.opener, deliver)
            self.assertFalse(watch._deliver_match_intros(*args, runner=run))
            self.assertFalse(watch._deliver_match_intros(*args, runner=run))
            persisted = state.read_text(encoding='utf-8')

        self.assertEqual(deliver.call_count, 2)
        for call in deliver.call_args_list:
            label, message, destination = call.args
            self.assertIn(label, {'first', 'second'})
            self.assertEqual(destination, watch.INTRO_URL)
            self.assertEqual(message.count('전세 잠실엘스 / 보증금 10억 1건'), 1)
            self.assertTrue(message.endswith('#match-intros'))
        state_data = json.loads(persisted)
        self.assertEqual(set(state_data['recipients']), {'first', 'second'})
        self.assertTrue(all(len(items) == 1 for items in state_data['recipients'].values()))
        for private_value in ('seek-1', 'listing-1', '잠실엘스', '100000'):
            self.assertNotIn(private_value, persisted)

    def test_ambiguous_send_failure_is_reserved_and_not_retried(self):
        rows = {kind: [] for kind in watch.INTRO_KINDS}
        deliver = mock.Mock(return_value=False)
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(watch, '_fetch_intro_rows', return_value=rows):
            state = Path(directory) / 'intro.json'
            args = ({watch.INTRO_ENABLED: '1'}, state, {'staff': RECIPIENT},
                    {'staff': ENTRY}, NOW, mock.sentinel.opener, deliver)
            self.assertTrue(watch._deliver_match_intros(
                *args, runner=runner_for([CANDIDATE])))
            self.assertFalse(watch._deliver_match_intros(
                *args, runner=runner_for([CANDIDATE])))
        self.assertEqual(deliver.call_count, 1)

    def test_node_failure_is_isolated_and_child_stderr_is_not_disclosed(self):
        private = '010-1234-5678 서울 송파구 private-address'
        errors = io.StringIO()
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(watch, '_fetch_intro_rows',
                                  return_value={kind: [] for kind in watch.INTRO_KINDS}), \
                mock.patch('sys.stderr', errors):
            failed = watch._deliver_match_intros(
                {watch.INTRO_ENABLED: '1'}, Path(directory) / 'intro.json',
                {'staff': RECIPIENT}, {'staff': ENTRY}, NOW, mock.sentinel.opener,
                mock.Mock(), runner=runner_for([], stderr=private, returncode=1),
            )
        self.assertTrue(failed)
        self.assertEqual(errors.getvalue(), 'Match intro watcher failed.\n')
        self.assertNotIn(private, errors.getvalue())

    def test_actual_node_cli_accepts_synthetic_stdin_and_outputs_sanitized_candidate(self):
        script = Path(__file__).parents[1] / 'scripts' / 'platform_match_intro_adapter.mjs'
        complexes = json.loads((Path(__file__).parents[1] / 'public' / 'jamsilsari' /
                                'data' / 'complexes.json').read_text(encoding='utf-8'))['complexes']
        payload = {
            'seeks': [{
                'id': 'seek-1', 'status': 'new', 'transaction_type': '전세',
                'places': ['잠실엘스'], 'budget_manwon': 100000,
                'rooms': '상관없어요', 'move_in': '아직 몰라요', 'needs': [],
            }],
            'listings': [{
                'id': 'listing-1', 'visibility': '롯데부동산', 'property_type': '전세',
                'address': '서울특별시 송파구 올림픽로 99 (잠실동, 잠실엘스)',
                'title': '채광 좋은 집', 'price': 100000, 'currency': 'KRW',
            }],
            'requests': [], 'states': [], 'complexes': complexes, 'now': NOW * 1000,
        }
        result = subprocess.run(
            ['node', str(script)], input=json.dumps(payload, ensure_ascii=False),
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        output = json.loads(result.stdout)
        self.assertEqual(len(output), 1)
        self.assertEqual({key: output[0][key] for key in
                          ('seekId', 'source', 'targetId', 'transaction', 'place', 'price')}, {
            'seekId': 'seek-1', 'source': 'listing', 'targetId': 'listing-1',
            'transaction': '전세', 'place': '잠실엘스', 'price': '보증금 10억',
        })
        self.assertIsInstance(output[0]['priceKey'], str)
        self.assertTrue(output[0]['priceKey'])
        self.assertNotIn('서울특별시', result.stdout)


if __name__ == '__main__':
    unittest.main()
