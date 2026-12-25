from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLATFORM = ROOT / 'docs' / 'platform'


class PlatformRequestWatchSqlTest(unittest.TestCase):
    def setUp(self):
        self.apply = (PLATFORM / 'apply-043-request-watch.sql').read_text(encoding='utf-8').lower()
        self.verify = (PLATFORM / 'verify-043-request-watch.sql').read_text(encoding='utf-8').lower()
        self.rollback = (PLATFORM / 'rollback-043-request-watch.sql').read_text(encoding='utf-8').lower()

    def test_apply_once_and_single_transaction(self):
        self.assertTrue(self.apply.lstrip().startswith("-- 043:"))
        self.assertIn("raise exception '043 already or partially applied'", self.apply)
        self.assertEqual(self.apply.count('begin;'), 1)
        self.assertTrue(self.apply.rstrip().endswith('commit;'))

    def test_rpc_is_service_role_only_and_tables_have_no_grants(self):
        self.assertIn('grant execute on function public.pf_request_watch_counts(timestamptz) to service_role;', self.apply)
        self.assertIn('revoke all on function public.pf_request_watch_counts(timestamptz)', self.apply)
        self.assertNotRegex(self.apply, r'grant\s+(?:select|insert|update|delete)[^;]*pf_request_watch')
        for role in ('public', 'anon', 'authenticated'):
            self.assertNotRegex(self.apply, rf'grant execute[^;]*pf_request_watch_counts[^;]*to {role}')

    def test_rpc_returns_only_counts_and_times(self):
        returns = re.search(r'create function public\.pf_request_watch_counts.*?returns table \((.*?)\)', self.apply, re.S).group(1)
        columns = [line.strip().split()[0].rstrip(',') for line in returns.splitlines() if line.strip()]
        self.assertEqual(columns, ['listing_count', 'withdrawal_count', 'fence_at', 'observed_at'])
        for forbidden in ('user_id', 'request_id', 'email', 'phone', 'name', 'address'):
            self.assertNotIn(forbidden, returns)

    def test_ordering_uses_serialized_monotonic_database_fence(self):
        self.assertGreaterEqual(self.apply.count('pg_advisory_xact_lock(43043, 1)'), 2)
        self.assertIn("greatest(clock_timestamp(), last_stamp + interval '1 microsecond')", self.apply)
        self.assertIn('e.event_at > since and e.event_at <= fence', self.apply)
        self.assertNotIn('created_at > since', self.apply)

    def test_initial_unhandled_and_both_arrival_triggers_are_covered(self):
        self.assertIn("from public.pf_listing_requests where status in ('new', 'reviewing')", self.apply)
        self.assertIn('from public.pf_members where deletion_requested_at is not null', self.apply)
        self.assertIn('after insert on public.pf_listing_requests', self.apply)
        self.assertIn('after update of deletion_requested_at on public.pf_members', self.apply)
        self.assertIn('old.deletion_requested_at is not null or new.deletion_requested_at is null', self.apply)

    def test_verify_is_rollback_only_and_checks_exact_acl_and_shape(self):
        self.assertIn('begin;', self.verify)
        self.assertIn('rollback;', self.verify)
        self.assertNotIn('commit;', self.verify)
        self.assertIn("array['listing_count','withdrawal_count','fence_at','observed_at']", self.verify)
        self.assertIn('043 request watch verify: ok', self.verify)

    def test_rollback_removes_only_043_objects(self):
        self.assertNotIn('cascade', self.rollback)
        self.assertNotIn('drop table public.pf_listing_requests', self.rollback)
        self.assertNotIn('drop table public.pf_members', self.rollback)
        for name in ('pf_request_watch_counts', 'pf_record_request_watch_event', 'pf_request_watch_events', 'pf_request_watch_clock'):
            self.assertIn(name, self.rollback)


if __name__ == '__main__':
    unittest.main()
