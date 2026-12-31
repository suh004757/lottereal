#!/usr/bin/env python3
"""Explicit one-report CMS transition and local static export. Never pushes Git."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import urlencode, urlsplit

try:
    from scripts.daily_article_job import SupabaseCMS, _publication_lock, exporter_command, render_linked_pages
    from scripts.lottereal_supabase import load_env, supabase_request
except ModuleNotFoundError:
    from daily_article_job import SupabaseCMS, _publication_lock, exporter_command, render_linked_pages
    from lottereal_supabase import load_env, supabase_request

SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*', re.ASCII)
FIELDS = 'id,slug,title,summary,report_md,evidence_json,metadata,created_at,updated_at,status'


class ReportCMS(SupabaseCMS):
    def exact(self, slug):
        status, rows = supabase_request('GET', 'market_reports', self.env,
            query='?' + urlencode(dict(select=FIELDS, slug=f'eq.{slug}', limit=2)))
        if status != 200 or not isinstance(rows, list) or len(rows) != 1 or rows[0].get('slug') != slug:
            raise RuntimeError('CMS target missing or not unique')
        return rows[0]

    def transition(self, row, destination):
        # Both the status and revision are conditions, not just the URL slug.
        filters = {k: f'eq.{row[k]}' for k in ('id', 'slug', 'status', 'updated_at')}
        try:
            supabase_request('PATCH', 'market_reports', self.env,
                {'status': destination}, query='?' + urlencode(filters), prefer='return=representation')
        except Exception:
            pass  # An error may have occurred after commit; read exact state below.


def identity(row):
    if row.get('id') is None or not row.get('updated_at'):
        raise RuntimeError('CMS target identity or revision missing')
    stable = {k: row[k] for k in FIELDS.split(',') if k not in ('status', 'updated_at')}
    return hashlib.sha256(json.dumps(stable, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def save_receipt(path, value):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
        staged = Path(stream.name)
        try:
            json.dump(value, stream)
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def export(repo, rows, slug, *, check=False):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8') as stream:
        json.dump(rows, stream, ensure_ascii=False)
        stream.flush()
        public = repo / "public"
        command = exporter_command(repo, Path(stream.name)) + [
            "--output-dir", str(public / "reports"), "--sitemap", str(public / "Sitemap.xml"),
            "--report-page", str(public / "report.html"),
        ]
        command[1] = str(Path(command[1]).resolve(strict=True))
        if slug is not None:
            command += ['--remove-slug', slug]
        if check:
            command.append('--check-only')
        result = subprocess.run(command, cwd=repo, capture_output=True, text=True, timeout=300)
        if result.returncode:
            raise RuntimeError(f'local exporter stopped: {result.stderr.strip()}')
        output = json.loads(result.stdout)
        if output.get('ok') is not True:
            raise RuntimeError('local exporter did not confirm completion')
        if not check:
            render_linked_pages(repo)
        return output['affectedFiles']


def run(repo, cms, slug, receipt_path, *, action, emit=print):
    if len(slug) > 160 or not SLUG.fullmatch(slug):
        raise ValueError('expected exactly one canonical slug')
    with _publication_lock(repo):
        receipt = json.loads(receipt_path.read_text()) if receipt_path.exists() else None
        current = cms.exact(slug)
        digest = identity(current)
        if receipt is not None and (receipt.get('slug'), receipt.get('identity')) != (slug, digest):
            raise RuntimeError('target differs from saved operation; nothing changed')
        if action == 'rollback' and not (receipt and receipt.get('started_published')):
            raise RuntimeError('no receipt proving this operation started with a published row; will not publish a draft')
        if receipt and receipt.get('confirmed_status') is not None and current['status'] == receipt['confirmed_status'] and current['updated_at'] != receipt['confirmed_revision']:
            raise RuntimeError('target revision changed after the saved operation; nothing changed')
        if current.get('status') not in ('published', 'draft'):
            raise RuntimeError('target is neither published nor draft')
        destination = 'published' if action == 'rollback' else 'draft'
        snapshots = cms.published_reports()
        others = [r for r in snapshots if r.get('slug') != slug]
        # Validate prospective outputs before changing CMS. The final export uses
        # fresh CMS input, so another missing report cannot slip past this check.
        preview = others + ([{**current, 'status': 'published'}] if destination == 'published' else [])
        affected = export(repo, preview, slug if destination == 'draft' else None, check=True)
        emit('preflight: validated local output; no CMS write during preflight')
        if action == 'plan':
            emit('affected public files (relative to public):')
            for filename in affected:
                emit(filename)
            return
        if receipt is None:
            receipt = dict(slug=slug, identity=digest, started_published=current['status'] == 'published')
        receipt.update(action=action, phase='before-cms')
        save_receipt(receipt_path, receipt)
        if current['status'] != destination:
            emit(f'CMS: conditional transition to {destination} requested; awaiting exact readback')
            cms.transition(current, destination)
        verified = cms.exact(slug)
        if identity(verified) != digest or verified['status'] != destination:
            raise RuntimeError('CMS readback did not confirm the exact expected row; static export not run')
        receipt.update(phase='cms-confirmed', confirmed_status=destination, confirmed_revision=verified['updated_at'])
        save_receipt(receipt_path, receipt)
        emit(f'CMS: {destination} confirmed; local static export pending')
        fresh = cms.published_reports()
        matching = [r for r in fresh if r.get('slug') == slug]
        if (destination == 'draft' and matching) or (destination == 'published' and len(matching) != 1):
            raise RuntimeError('published read does not agree with exact CMS state')
        export(repo, fresh, slug if destination == 'draft' else None)
        receipt['phase'] = 'local-export-complete'
        save_receipt(receipt_path, receipt)
        emit('local export complete; no commit, push or deployment performed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('plan', 'apply', 'rollback'))
    parser.add_argument('slug')
    parser.add_argument('--env', type=Path, required=True, help='explicit operator-authorized CMS configuration file')
    args = parser.parse_args()
    if len(args.slug) > 160 or not SLUG.fullmatch(args.slug):
        parser.error('expected exactly one canonical slug')
    if not args.env.is_file():
        parser.error('CMS configuration file missing')
    repo = Path(__file__).resolve().parents[1]
    common = Path(subprocess.check_output(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd=repo, text=True).strip())
    env = load_env(args.env, include_process=False)
    url = urlsplit(env.get('SUPABASE_URL', ''))
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ('', '/'):
        parser.error('CMS must use an explicit HTTPS origin')
    fingerprint = hashlib.sha256(url.netloc.lower().encode()).hexdigest()[:16]
    receipt = common / f'report-takedown-{fingerprint}-{args.slug}.json'
    try:
        run(repo, ReportCMS(env), args.slug, receipt, action=args.action)
    except Exception as error:
        # Never echo backend payloads or response bodies to the terminal.
        message = str(error) if type(error) is RuntimeError and not str(error).startswith('Supabase ') else type(error).__name__
        print(f'Stopped: {message}. Receipt (if created): {receipt}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
