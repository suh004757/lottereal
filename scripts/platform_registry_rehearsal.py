"""Synthetic-only registry rehearsal. Run as a module; always rolls back."""
import argparse
import asyncio
import json
import shlex
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4
import asyncpg
from scripts.platform_registry_check import run_registry

async def main(env, host):
    raw = next(line.partition('=')[2] for line in env.read_text().splitlines() if line.startswith('JSL_DB_URL='))
    dsn, = shlex.split(raw)
    u = urlsplit(dsn)
    if (not __debug__ or u.scheme not in ('postgres', 'postgresql')
            or u.hostname not in ('localhost', '127.0.0.1', 'host.docker.internal')
            or u.port != 44322 or u.path != '/postgres' or u.query or u.fragment):
        raise ValueError('synthetic rehearsal requires the local database and enabled assertions')
    db = await asyncpg.connect(dsn, host=host,port=44322,timeout=6,command_timeout=12)
    tx = db.transaction()
    await tx.start()
    ident = uuid4()
    number = 'QA-'+str(ident)
    try:
        await db.execute('INSERT INTO public.pf_offices(id,registration_no,office_name,address,representative,registered_phone,created_by,documents_checked_by,documents_checked_at,representative_checked_by,representative_checked_at) VALUES($1,$2,$3,$4,$5,$6,$1,$1,now(),$1,now())',ident,number,'합성 사무소','서울 송파구 합성로','합성인','02-000-0000')
        await db.execute("SET LOCAL ROLE service_role")
        await db.fetchval("SELECT set_config('request.jwt.claims',$1,true)",json.dumps({'role':'service_role'}))
        writes = 0
        async def rpc(name,args):
            nonlocal writes
            if name == 'pf_registry_targets':
                rows = await db.fetch('SELECT id, registration_no FROM public.pf_registry_targets() WHERE id=$1',ident)
                assert len(rows)==1
                return [{**dict(r),'id':str(r['id'])} for r in rows]
            assert name == 'admin_record_office_registry' and args['office_id']==str(ident)
            await db.execute('SELECT public.admin_record_office_registry($1,$2,$3,$4,$5,$6)',ident,args['registry_status'],args['source'],args['sanction_type'],*(date.fromisoformat(args[k]) if args[k] else None for k in ('sanction_from','sanction_to')))
            writes += 1
        good={'RESULT':{'CODE':'INFO-000'},'row':[{'중개업등록번호':number,'상태구분':'폐업'}]}
        assert (await run_registry(rpc,good))['written']==0
        for bad in ({}, {'RESULT':{'CODE':'INFO-000'}, 'row':[]}, {'RESULT':{'CODE':'ERROR-500'},'row':good['row']}):
            assert (await run_registry(rpc,bad,apply=True))['written']==0
        assert writes==0
        assert (await run_registry(rpc,good,apply=True))['written']==1 and writes==1
        await db.execute('RESET ROLE')
        row=await db.fetchrow('SELECT registry_status,registry_source,registry_checked_at FROM public.pf_offices WHERE id=$1',ident)
        assert (row['registry_status'],row['registry_source'])==('폐업','seoul_api') and row['registry_checked_at'] is not None
        assert await db.fetchval("SELECT count(*) FROM public.pf_office_events WHERE office_id=$1 AND action='registry'",ident)==1
    finally:
        await tx.rollback()
        assert not await db.fetchval('SELECT EXISTS (SELECT FROM public.pf_offices WHERE id=$1)',ident)
        await db.close()
    print('Synthetic PostgreSQL: target -> dry-run/error/empty with zero writes -> explicit record -> exact readback and event -> rollback verified')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', required=True, type=Path)
    parser.add_argument('--host', required=True, choices=('host.docker.internal', '127.0.0.1', 'localhost'))
    args = parser.parse_args()
    try:
        asyncio.run(main(args.env_file, args.host))
    except Exception as e:
        print('Registry rehearsal failed:', type(e).__name__, getattr(e, 'sqlstate', None))
        raise SystemExit(1) from None
