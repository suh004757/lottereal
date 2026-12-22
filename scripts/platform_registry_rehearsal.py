"""Synthetic-only registry job rehearsal. Always rolls its exact test row back."""
import argparse
import asyncio
import json
import shlex
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import asyncpg

from scripts.platform_registry_job import run_job


async def main(env, host):
    raw = next(line.partition('=')[2] for line in env.read_text().splitlines() if line.startswith('JSL_DB_URL='))
    dsn, = shlex.split(raw)
    parsed = urlsplit(dsn)
    if (not __debug__ or parsed.scheme not in ('postgres', 'postgresql')
            or parsed.hostname not in ('localhost', '127.0.0.1', 'host.docker.internal')
            or parsed.port != 44322 or parsed.path != '/postgres' or parsed.query or parsed.fragment):
        raise ValueError('synthetic rehearsal requires the local database and enabled assertions')

    db = await asyncpg.connect(dsn, host=host, port=44322, timeout=6, command_timeout=12)
    tx = db.transaction()
    await tx.start()
    ident = uuid4()
    number = 'QA-' + str(ident)
    writes = 0
    payload = None
    try:
        await db.execute(
            'INSERT INTO public.pf_offices(id,registration_no,office_name,address,representative,'
            'registered_phone,created_by,documents_checked_by,documents_checked_at,'
            'representative_checked_by,representative_checked_at) '
            'VALUES($1,$2,$3,$4,$5,$6,$1,$1,now(),$1,now())',
            ident, number, '합성 사무소', '서울 송파구 합성로', '합성인', '02-000-0000',
        )
        await db.execute('SET LOCAL ROLE service_role')
        await db.fetchval("SELECT set_config('request.jwt.claims',$1,true)", json.dumps({'role': 'service_role'}))

        async def rpc(name, args):
            nonlocal writes
            if name == 'pf_registry_targets':
                rows = await db.fetch(
                    'SELECT id, registration_no FROM public.pf_registry_targets() WHERE id=$1', ident
                )
                assert len(rows) == 1
                return [{**dict(row), 'id': str(row['id'])} for row in rows]
            assert name == 'admin_record_office_registry' and args['office_id'] == str(ident)
            await db.execute(
                'SELECT public.admin_record_office_registry($1,$2,$3,$4,$5,$6)',
                ident, args['registry_status'], args['source'], args['sanction_type'],
                *(date.fromisoformat(args[key]) if args[key] else None
                  for key in ('sanction_from', 'sanction_to')),
            )
            writes += 1

        def fetch_page(key, start, end):
            assert key == 'synthetic-key' and start == 1 and end == 1000
            if isinstance(payload, Exception):
                raise payload
            return payload

        def response(status):
            return {'landBizInfo': {'RESULT': {'CODE': 'INFO-000'}, 'list_total_count': 1,
                                    'row': [{'REST_BRKR_INFO': number, 'STTS_SE': status}]}}

        payload = response('영업중')
        assert (await run_job({'SEOUL_OPEN_DATA_KEY': 'synthetic-key'}, fetch_page, rpc))['written'] == 1
        await db.execute('RESET ROLE')
        assert await db.fetchval('SELECT registry_status FROM public.pf_offices WHERE id=$1', ident) == '영업'
        await db.execute('SET LOCAL ROLE service_role')

        payload = response('폐업')
        assert (await run_job({'SEOUL_OPEN_DATA_KEY': 'synthetic-key'}, fetch_page, rpc))['written'] == 1
        await db.execute('RESET ROLE')
        row = await db.fetchrow(
            'SELECT registry_status, registry_source FROM public.pf_offices WHERE id=$1', ident
        )
        assert tuple(row) == ('폐업', 'seoul_api')
        await db.execute('SET LOCAL ROLE service_role')

        before = writes
        payload = OSError('synthetic request error')
        assert (await run_job({'SEOUL_OPEN_DATA_KEY': 'synthetic-key'}, fetch_page, rpc))['status'] == 'api_error'
        payload = {'landBizInfo': {'RESULT': {'CODE': 'INFO-200'}, 'list_total_count': 0, 'row': []}}
        assert (await run_job({'SEOUL_OPEN_DATA_KEY': 'synthetic-key'}, fetch_page, rpc))['status'] == 'empty_response'

        def forbidden(*args, **kwargs):
            raise AssertionError('missing key performed I/O')
        assert (await run_job({}, forbidden, forbidden))['status'] == 'missing_key'
        assert writes == before
        await db.execute('RESET ROLE')
        assert await db.fetchval(
            "SELECT count(*) FROM public.pf_office_events WHERE office_id=$1 AND action='registry'", ident
        ) == 2
    finally:
        await tx.rollback()
        assert not await db.fetchval('SELECT EXISTS (SELECT FROM public.pf_offices WHERE id=$1)', ident)
        await db.close()

    print('Synthetic PostgreSQL: normal/closed recorded; request error/empty/no-key wrote zero; rollback verified')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', required=True, type=Path)
    parser.add_argument('--host', required=True, choices=('host.docker.internal', '127.0.0.1', 'localhost'))
    args = parser.parse_args()
    try:
        asyncio.run(main(args.env_file, args.host))
    except Exception as error:
        print('Registry rehearsal failed:', type(error).__name__, getattr(error, 'sqlstate', None))
        raise SystemExit(1) from None
