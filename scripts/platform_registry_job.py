#!/usr/bin/env python3
"""Run the office registry status chain once.

The Seoul and Supabase credentials are read from a server dotenv file. When the
Seoul key is absent, the command exits successfully before any API or database
request. This module does not install or modify a scheduler.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import sys
from urllib.parse import quote
from urllib.request import Request, urlopen

from scripts.platform_registry_check import run_registry

DEFAULT_ENV = Path('/opt/data/.env')
SEOUL_API = 'http://openapi.seoul.go.kr:8088'
PAGE_SIZE = 1000
MAX_TOTAL = 100_000
MAX_RESPONSE_BYTES = 16 * 1024 * 1024


def load_private_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if path.is_file():
        for line in path.read_text(encoding='utf-8').splitlines():
            if not line or line.lstrip().startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    for key in ('SEOUL_OPEN_DATA_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY',
                'SUPABASE_SERVICE_ROLE_KEY'):
        if key in os.environ:
            values[key] = os.environ[key]
    return values


def _root(payload):
    if not isinstance(payload, dict):
        return None
    root = payload.get('landBizInfo')
    return root if isinstance(root, dict) else None


def _normalized_row(row):
    if not isinstance(row, dict):
        return None

    def first(*keys):
        for key in keys:
            if key in row:
                return row[key]
        return None

    return {
        '중개업등록번호': first('REST_BRKR_INFO', '중개업등록번호'),
        '상태구분': first('STTS_SE', '상태구분'),
        '행정처분 시작일': first(
            'ADMS_DSPSN_BGNG_YMD', 'ADMS_DSPSN_STRT_DT', '행정처분 시작일'
        ),
        '행정처분 종료일': first(
            'ADMS_DSPSN_END_YMD', 'ADMS_DSPSN_END_DT', '행정처분 종료일'
        ),
    }


def collect_response(api_key, fetch_page):
    """Fetch every Seoul page before returning any candidate registry updates."""
    first = fetch_page(api_key, 1, PAGE_SIZE)
    root = _root(first)
    if root is None:
        return 'api_error', None
    result = root.get('RESULT')
    rows = root.get('row')
    if isinstance(result, dict) and result.get('CODE') == 'INFO-200' and rows in (None, []):
        return 'empty_response', None
    if (not isinstance(result, dict) or result.get('CODE') != 'INFO-000'
            or not isinstance(rows, list) or not rows):
        return 'api_error', None
    total = root.get('list_total_count')
    if not isinstance(total, int) or isinstance(total, bool) or not 1 <= total <= MAX_TOTAL:
        return 'api_error', None

    all_rows = list(rows)
    start = PAGE_SIZE + 1
    while start <= total:
        end = min(start + PAGE_SIZE - 1, total)
        page = fetch_page(api_key, start, end)
        page_root = _root(page)
        page_rows = page_root.get('row') if page_root else None
        page_result = page_root.get('RESULT') if page_root else None
        if (not isinstance(page_result, dict) or page_result.get('CODE') != 'INFO-000'
                or not isinstance(page_rows, list) or not page_rows):
            return 'api_error', None
        all_rows.extend(page_rows)
        start = end + 1
    if len(all_rows) != total:
        return 'api_error', None

    normalized = [_normalized_row(row) for row in all_rows]
    if any(row is None for row in normalized):
        return 'api_error', None
    return 'ok', {
        'RESULT': {'CODE': 'INFO-000'},
        'list_total_count': total,
        'row': normalized,
    }


async def run_job(env, fetch_page, rpc):
    """Execute targets -> Seoul comparison -> registry records, fail closed."""
    api_key = env.get('SEOUL_OPEN_DATA_KEY', '').strip()
    if not api_key:
        return {'status': 'missing_key', 'written': 0, 'manual_review': 0}

    try:
        targets = await rpc('pf_registry_targets', {})
    except Exception:
        return {'status': 'database_error', 'written': 0, 'manual_review': 0}
    if targets == []:
        return {'status': 'no_targets', 'written': 0, 'manual_review': 0}
    if not isinstance(targets, list):
        return {'status': 'database_error', 'written': 0, 'manual_review': 0}

    try:
        status, response = collect_response(api_key, fetch_page)
    except Exception:
        return {'status': 'api_error', 'written': 0, 'manual_review': 0}
    if response is None:
        return {'status': status, 'written': 0, 'manual_review': 0}

    async def pinned_rpc(name, args):
        if name == 'pf_registry_targets':
            return targets
        return await rpc(name, args)

    try:
        result = await run_registry(pinned_rpc, response, apply=True)
    except Exception:
        return {'status': 'database_error', 'written': 0, 'manual_review': 0}
    return {
        'status': 'ok',
        'written': result['written'],
        'manual_review': len(result['manual_review']),
    }


def make_seoul_fetcher(opener=urlopen):
    def fetch_page(api_key, start, end):
        encoded_key = quote(api_key, safe='')
        request = Request(
            f'{SEOUL_API}/{encoded_key}/json/landBizInfo/{start}/{end}/',
            headers={'Accept': 'application/json', 'User-Agent': 'LotteReal-Registry-Job/1.0'},
        )
        with opener(request, timeout=20) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise ValueError('Seoul response too large')
        return json.loads(body.decode('utf-8'))
    return fetch_page


def make_supabase_rpc(env, opener=urlopen):
    base = env.get('SUPABASE_URL', '').rstrip('/')
    key = env.get('SUPABASE_SECRET_KEY') or env.get('SUPABASE_SERVICE_ROLE_KEY')

    async def rpc(name, args):
        if not base or not key:
            raise RuntimeError('server Supabase configuration is missing')
        if name not in {'pf_registry_targets', 'admin_record_office_registry'}:
            raise ValueError('unexpected RPC')
        request = Request(
            f'{base}/rest/v1/rpc/{name}',
            data=json.dumps(args, ensure_ascii=False).encode('utf-8'),
            method='POST',
            headers={
                'apikey': key,
                'Authorization': f'Bearer {key}',
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'User-Agent': 'LotteReal-Registry-Job/1.0',
            },
        )
        with opener(request, timeout=20) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise ValueError('Supabase response too large')
        return json.loads(body.decode('utf-8')) if body else None

    return rpc


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument(
        '--env-file', type=Path,
        default=Path(os.environ.get('LOTTEREAL_ENV_PATH', DEFAULT_ENV)),
        help='server dotenv path (default: /opt/data/.env)',
    )
    args = parser.parse_args(argv)
    try:
        env = load_private_env(args.env_file)
        result = asyncio.run(run_job(env, make_seoul_fetcher(), make_supabase_rpc(env)))
    except (OSError, UnicodeError, ValueError):
        result = {'status': 'configuration_error', 'written': 0, 'manual_review': 0}
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0 if result['status'] in {'ok', 'missing_key', 'no_targets', 'empty_response'} else 1


if __name__ == '__main__':
    sys.exit(main())
