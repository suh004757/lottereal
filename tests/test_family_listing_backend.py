from pathlib import Path
import unittest


REPO = Path(__file__).resolve().parents[1]
PUBLIC = REPO / "public"


class FamilyListingBackendTest(unittest.TestCase):
    def test_archive_is_owner_only_and_never_direct_delete(self):
        migrations = '\n'.join(
            path.read_text(encoding='utf-8')
            for path in sorted((REPO / 'supabase' / 'migrations').glob('*.sql'))
        ).lower()
        adapter = (PUBLIC / 'js' / 'services' / 'familyListingAdapter.js').read_text(encoding='utf-8')
        self.assertNotIn('on public.family_listing_records\nfor delete', migrations)
        self.assertIn('archive_family_listing_as_owner', migrations)
        self.assertIn("family_role = 'owner'", migrations)
        self.assertIn('deleted_at is null', migrations)
        self.assertIn(".rpc('archive_family_listing_as_owner'", adapter)
        self.assertNotIn(".from('family_listing_records')\n    .delete(", adapter)

    def test_backend_auto_apply_is_service_only_and_excludes_sensitive_fields(self):
        migration = (REPO / 'supabase' / 'migrations' / '020_auto_apply_family_listing_parse.sql').read_text(encoding='utf-8').lower()
        self.assertIn('auto_apply_family_listing_parse', migration)
        self.assertIn('grant execute on function public.auto_apply_family_listing_parse', migration)
        self.assertIn('to service_role', migration)
        self.assertIn('revoke all on function public.auto_apply_family_listing_parse', migration)
        self.assertIn('saved := current_record', migration)
        function_body = migration.split('create or replace function public.auto_apply_family_listing_parse', 1)[1]
        for field in ('internal_notes', 'assigned_to', 'status'):
            self.assertNotIn(f"p_suggestions -> '{field}'", function_body)
        actor_migration = (REPO / 'supabase' / 'migrations' / '021_family_auto_apply_event_actor.sql').read_text(encoding='utf-8').lower()
        self.assertIn("auth.role() = 'service_role'", actor_migration)
        self.assertIn('actor_id := new.created_by', actor_migration)

    def test_private_adapter_has_no_delete_or_public_publish(self):
        adapter = (PUBLIC / 'js' / 'services' / 'familyListingAdapter.js').read_text(encoding='utf-8')
        self.assertIn(".from('family_listing_records')", adapter)
        self.assertIn(".from('family_listing_events')", adapter)
        self.assertIn('.insert(', adapter)
        self.assertIn('.update(', adapter)
        self.assertNotIn('.delete(', adapter)
        self.assertNotIn('property_listings', adapter)
        self.assertNotIn('service_role', adapter.lower())

    def test_migration_denies_anon_and_limits_family_accounts(self):
        migration = (REPO / 'supabase' / 'migrations' / '015_family_listing_records.sql').read_text(encoding='utf-8').lower()
        self.assertIn('enable row level security', migration)
        self.assertIn('revoke all privileges on table public.family_listing_records from anon, authenticated, public', migration)
        self.assertIn('grant select, insert, update on table public.family_listing_records to authenticated', migration)
        self.assertNotIn('grant select on table public.family_listing_records to anon', migration)
        self.assertNotIn('grant delete', migration)
        self.assertNotIn('for delete', migration)
        self.assertIn('public.is_family_listing_member()', migration)
        self.assertGreaterEqual(migration.count('public.is_family_listing_member()'), 5)
        self.assertIn('security definer', migration)

    def test_membership_allows_multiple_daughters_but_one_owner_and_spouse(self):
        migration = (REPO / 'supabase' / 'migrations' / '023_allow_multiple_daughter_members.sql').read_text(encoding='utf-8').lower()
        self.assertIn('drop constraint family_listing_members_family_role_key', migration)
        self.assertIn("where family_role = 'owner'", migration)
        self.assertIn("where family_role = 'spouse'", migration)
        self.assertNotIn("where family_role = 'daughter'", migration)
        self.assertNotIn('delete from public.family_listing_members', migration)

    def test_parse_source_is_immutable_and_not_publicly_mutable(self):
        adapter = (PUBLIC / 'js' / 'services' / 'familyListingAdapter.js').read_text(encoding='utf-8')
        migration = (REPO / 'supabase' / 'migrations' / '016_family_listing_parse_reviews.sql').read_text(encoding='utf-8').lower()
        self.assertIn(".from('family_listing_parse_reviews')", adapter)
        self.assertIn('create table if not exists public.family_listing_parse_reviews', migration)
        self.assertIn('source_text cannot be changed', migration)
        self.assertNotIn('grant delete', migration)
        self.assertNotIn('for delete', migration)


if __name__ == '__main__':
    unittest.main()
