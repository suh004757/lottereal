// Run against a fresh disposable local cluster with PG_TEST_BIN and PG_TEST_NODE_PG.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';

const {Client} = createRequire(import.meta.url)(process.env.PG_TEST_NODE_PG || 'pg');
const bin = process.env.PG_TEST_BIN || '';
const dir = mkdtempSync(join(tmpdir(),'pg072-'));
const data = join(dir,'data');
const pg = (name,...args) => execFileSync(bin ? join(bin,name) : name,args,{stdio:['ignore','ignore','inherit']});
const connect = async () => {
  const db = new Client({host:dir,port:54722,database:'postgres',user:'fixture',statement_timeout:10000});
  await db.connect(); return db;
};
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file = path => readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const sql = (db,name) => db.query(file(`docs/platform/${name}-072-listing-number.sql`));
let db, other, started;
try {
  pg('initdb','-D',data,'-U','fixture','-A','trust','--locale=C','-E','UTF8');
  pg('pg_ctl','-D',data,'-l',join(dir,'pg.log'),'-o',`-h '' -p 54722 -k ${dir}`,'-w','start');
  started = true;
  db = await connect(); other = await connect();
  await db.query(file('tests/imported_ad_071_db_bootstrap.sql'));
  await db.query(`alter table public.property_listings add column created_at timestamptz default now();
    create table public.external_inquiry_receipts(source text,listing_number text,transaction_type text,received_hour timestamptz,status text,expires_at timestamptz);`);
  await db.query(file('supabase/migrations/013_external_inquiry_activity_archive_rpc.sql'));


  await db.query(file('docs/platform/apply-052-owner-check.sql'));

  const suite071 = execFileSync('bash',[new URL('../tests/run_imported_ad_071_db.sh',import.meta.url).pathname,'--local-sql'],{encoding:'utf8'});
  await db.query(suite071);
  await db.query(file('docs/platform/apply-071-imported-ad-publication.sql'));
  const insert = (client,n,address='삼전동 9999-1',created='2026-01-03') => client.query(
    'insert into public.property_listings(id,address,created_at) values($1,$2,$3)',[id(n),address,created]);
  const number = async n => (await db.query('select listing_number from public.pf_public_listing_numbers where listing_id=$1',[id(n)])).rows[0]?.listing_number;
  await insert(db,722,'삼전동 9999-2','2026-01-02');
  await insert(db,721,'삼전동 9999-1','2026-01-01');
  await sql(db,'apply'); await sql(db,'verify'); await sql(db,'apply');
  assert.equal(await number(721),'삼전 1번');
  assert.equal(await number(722),'삼전 2번');
  await db.query('begin'); await insert(db,723);
  const second = insert(other,724);
  for (let attempts = 0;; attempts++) {
    const {rows} = await db.query('select pg_blocking_pids($1) as blockers',[other.processID]);
    if (rows[0].blockers.includes(db.processID)) break;
    assert.ok(attempts < 150,'second writer must wait on the counter');
    await new Promise(resolve => setTimeout(resolve,10));
  }
  await db.query('commit'); await second;
  assert.equal(await number(723),'삼전 3번'); assert.equal(await number(724),'삼전 4번');
  await db.query("update public.property_listings set address='잠실동 9999-1' where id=$1",[id(723)]);
  assert.equal(await number(723),'삼전 3번');
  await db.query('delete from public.property_listings where id=$1',[id(724)]);
  await insert(db,725);
  assert.equal(await number(725),'삼전 5번');
  await insert(db,726,'시험로 9999'); assert.equal(await number(726),'잠실살이 1번');
  await db.query('update public.property_listings set closed_at=now() where id=$1',[id(725)]);
  await db.query('set role anon');
  assert.equal(await number(725),undefined);
  await assert.rejects(db.query('delete from public.pf_listing_number_ledger'),{code:'42501'});
  await assert.rejects(db.query('delete from public.pf_public_listing_numbers'),error => ['42501','55000'].includes(error.code));
  await assert.rejects(db.query('select * from public.pf_imported_ad_renewals'),{code:'42501'});
  await db.query('reset role');
  await db.query('set role authenticated');
  await assert.rejects(db.query('select * from public.pf_admin_listing_numbers($1)',[[id(725)]]),{code:'42501'});
  await db.query('reset role');
  await db.query(file('tests/listing_number_072_import.sql'));
  await sql(db,'rollback');
  assert.equal((await db.query("select to_regclass('public.pf_public_listing_numbers') as v")).rows[0].v,null);
  await insert(db,727);
  await sql(db,'apply'); await sql(db,'verify');
  assert.equal(await number(723),'삼전 3번'); assert.equal(await number(727),'삼전 6번');
  console.log('071 regression and 072 apply, verify, concurrent allocation, privacy, rollback, reapply: passed');
} finally {
  await Promise.allSettled([db?.end(),other?.end()]);
  if (started) spawnSync(bin ? join(bin,'pg_ctl') : 'pg_ctl',['-D',data,'-m','fast','-w','stop'],{stdio:'ignore'});
  rmSync(dir,{recursive:true,force:true});
}
