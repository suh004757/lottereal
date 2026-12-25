import copy
import json
from unittest.mock import patch

from scripts import report_takedown
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPORT = ROOT / 'scripts/export_static_reports.mjs'


def row(slug):
    return dict(id=slug, slug=slug, title=f'Synthetic {slug}', summary='Fixture only',
                report_md='## Synthetic body', evidence_json=[], metadata={}, status='published',
                created_at='2026-01-01T00:00:00Z', updated_at='2026-01-01T00:00:00Z')


class ExactExportTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.public = self.root / 'public'
        self.public.mkdir()
        for name in ('report.html', 'Sitemap.xml'):
            (self.public / name).write_bytes((ROOT / 'public' / name).read_bytes())
        self.input = self.root / 'input.json'
        self.assertEqual(self.export(['target', 'keeper']).returncode, 0)
        subprocess.run(['git','init','-q',str(self.root)], check=True)
        os_scripts = self.root / 'scripts'
        os_scripts.symlink_to(ROOT / 'scripts', target_is_directory=True)
        self.receipt = self.root / 'receipt.json'

    def export(self, slugs, *flags):
        self.input.write_text(json.dumps([row(slug) if isinstance(slug, str) else slug for slug in slugs]))
        return subprocess.run(['node', str(EXPORT), '--input', str(self.input), '--output-dir',
                               str(self.public / 'reports'), '--sitemap', str(self.public / 'Sitemap.xml'),
                               '--report-page', str(self.public / 'report.html'), *flags],
                              capture_output=True, text=True, timeout=30)

    def snapshot(self):
        return {p.relative_to(self.public): p.read_bytes() for p in self.public.rglob('*') if p.is_file()}

    def assert_article(self, slug, present):
        self.assertEqual((self.public / 'reports' / f'{slug}.html').exists(), present)
        for name in ('report.html', 'Sitemap.xml', 'rss.xml'):
            self.assertEqual(f'reports/{slug}.html' in (self.public / name).read_text(), present, name)
        self.assertEqual(f'"{slug}"' in (self.public / 'js/generated/reportSlugs.mjs').read_text(), present)

    def test_exact_removal_and_next_regular_export(self):
        result = self.export(['keeper'], '--remove-slug', 'target')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_article('target', False)
        self.assert_article('keeper', True)
        result = self.export(['keeper', 'next'])
        self.assertEqual(result.returncode, 0, result.stderr)
        for slug in ('keeper', 'next'):
            self.assert_article(slug, True)
        self.assert_article('target', False)

    def test_exact_editors_link_is_disabled_and_restored(self):
        archive = self.public / 'report.html'
        archive.write_text(archive.read_text().replace('</main>', '<a href="reports/target.html">Featured</a></main>'))
        self.assertEqual(self.export(['keeper'],'--remove-slug','target').returncode,0)
        self.assertIn('data-withdrawn-href="reports/target.html">Featured',archive.read_text())
        self.assertEqual(self.export(['target','keeper']).returncode,0)
        self.assertIn('<a href="reports/target.html">Featured',archive.read_text())

    def test_link_plan_unlinks_and_restores_body_and_editorial_links(self):
        class LocalCMS:
            rows = {slug: row(slug) for slug in ('target', 'keeper')}
            def exact(self, slug):
                return copy.deepcopy(self.rows[slug])
            def transition(self, previous, destination):
                self.rows[previous['slug']]['status'] = destination
            def published_reports(self):
                return copy.deepcopy([r for r in self.rows.values() if r['status'] == 'published'])

        cms = LocalCMS()
        markdown = 'Before [body label](https://lottes.co.kr/reports/target.html) after.'
        cms.rows['keeper']['report_md'] = markdown
        editorial = self.public / 'insights.html'
        original = ('<p>Before <a href=\'/reports/target.html?q=1#top\'><em>label</em></a> after.</p>'
                    '<a class="insight-card" href="reports/target.html"><h2>Card</h2></a>'
                    '<a href="https://other.example/reports/target.html">External</a>')
        editorial.write_text(original)
        messages = []
        def run(action):
            report_takedown.run(self.root, cms, 'target', self.receipt, action=action, emit=messages.append)

        before = self.snapshot()
        run('plan')
        for name in ('insights.html', 'reports/keeper.html', 'reports/target.html'):
            self.assertIn(name, '\n'.join(messages))
        self.assertEqual(before, self.snapshot())
        run('apply')
        body = self.public / 'reports' / 'keeper.html'
        self.assertIn('Before body label after.', body.read_text())
        self.assertIn('<em>label</em>', editorial.read_text())
        self.assertIn('hidden', editorial.read_text())
        self.assertNotRegex(editorial.read_text(), r"\shref='/reports/target\.html")
        self.assertIn('href="https://other.example/reports/target.html"', editorial.read_text())
        self.assertEqual(markdown, cms.rows['keeper']['report_md'])
        withdrawn = self.snapshot()
        run('apply')
        self.assertEqual(withdrawn, self.snapshot())
        self.assertEqual(self.export([cms.rows['keeper']]).returncode, 0)
        self.assertEqual(withdrawn, self.snapshot())
        run('rollback')
        self.assertEqual(original, editorial.read_text())
        self.assertIn('<a href="target.html">body label</a>', body.read_text())
        restored = self.snapshot()
        run('rollback')
        self.assertEqual(restored, self.snapshot())

    def test_hardcoded_script_link_stops_before_cms_write(self):
        class LocalCMS:
            def exact(self, slug):
                return row(slug)
            def transition(self, previous, destination):
                raise AssertionError('must stop before CMS change')
            def published_reports(self):
                return [row('target'), row('keeper')]

        script = self.public / 'jamsilsari/js/browsePage.mjs'
        script.parent.mkdir(parents=True)
        script.write_text("const url = '../reports/target.html#details';")
        before = self.snapshot()
        for action in ('plan', 'apply'):
            with self.assertRaisesRegex(RuntimeError, 'jamsilsari/js/browsePage.mjs'):
                report_takedown.run(self.root, LocalCMS(), 'target', self.receipt, action=action)
        self.assertFalse(self.receipt.exists())
        self.assertEqual(before, self.snapshot())

    def test_already_missing_html_does_not_hide_unrelated_loss(self):
        (self.public / 'reports' / 'keeper.html').unlink()
        before = self.snapshot()
        result = self.export([], '--remove-slug', 'target')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('keeper', result.stderr)
        self.assertEqual(self.snapshot(), before)

    def test_rejects_extra_loss_even_with_new_slug_keeping_count(self):
        before = self.snapshot()
        result = self.export(['new-one', 'new-two'], '--remove-slug', 'target')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('keeper', result.stderr)
        self.assertEqual(before, self.snapshot())

    def test_check_only_does_not_mutate_and_target_cannot_be_in_input(self):
        before = self.snapshot()
        result = self.export(['keeper'], '--remove-slug', 'target', '--check-only')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(before, self.snapshot())
        self.assertNotEqual(self.export(['target', 'keeper'], '--remove-slug', 'target').returncode, 0)
        self.assertEqual(before, self.snapshot())

    def test_cli_core_recovers_partial_export_and_rolls_back_without_losing_later_report(self):
        class LocalCMS:
            rows = {slug: row(slug) for slug in ('target','keeper')}
            writes = []

            def exact(self, slug):
                return copy.deepcopy(self.rows[slug])

            def transition(self, previous, destination):
                self.writes.append((previous['slug'], destination))
                self.rows[previous['slug']]['status'] = destination

            def published_reports(self):
                return copy.deepcopy([r for r in self.rows.values() if r['status'] == 'published'])

        cms = LocalCMS()
        run = lambda action: report_takedown.run(self.root, cms, 'target', self.receipt, action=action, emit=lambda _: None)
        run('plan')
        self.assertEqual(cms.writes, [])
        exporter = report_takedown.export
        def interrupted(repo, rows, slug, *, check=False):
            if not check:
                raise RuntimeError('synthetic export interruption')
            return exporter(repo, rows, slug, check=True)
        with patch.object(report_takedown,'export',interrupted):
            with self.assertRaisesRegex(RuntimeError,'synthetic export interruption'):
                run('apply')
        self.assertEqual(json.loads(self.receipt.read_text())['phase'],'cms-confirmed')
        self.assert_article('target', True)
        run('apply')
        run('apply')
        self.assertEqual(cms.writes,[('target','draft')])
        self.assert_article('target', False)
        self.assert_article('keeper', True)
        cms.rows['next'] = row('next')
        self.assertEqual(self.export(['keeper','next']).returncode, 0)
        run('rollback')
        run('rollback')
        self.assertEqual(cms.writes,[('target','draft'),('target','published')])
        for slug in ('target','keeper','next'):
            self.assert_article(slug, True)

    def test_without_receipt_draft_cannot_be_published(self):
        class DraftCMS:
            def exact(self, slug):
                return {**row(slug),'status':'draft'}
        with self.assertRaisesRegex(RuntimeError,'will not publish a draft'):
            report_takedown.run(self.root,DraftCMS(),'target',self.receipt,action='rollback')


if __name__ == '__main__':
    unittest.main()
