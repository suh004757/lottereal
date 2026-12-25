// Only an in-memory PostgreSQL database with synthetic rows is used here.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

if (!process.env.PGLITE_ENTRY) throw new Error('Set PGLITE_ENTRY to the local PGlite module');
const {PGlite} = await import(pathToFileURL(process.env.PGLITE_ENTRY));
const db = new PGlite();
const apply = async name => db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url),'utf8'));
const sql = statement => db.exec(statement);
const rows = async (statement, args) => (await db.query(statement,args)).rows;
const open = '00000000-0000-4000-8000-000000000001';
const closed = '00000000-0000-4000-8000-000000000002';
const actor = '00000000-0000-4000-8000-000000000003';
const listingChange = (id,value) => rows('select public.admin_set_listing_deleted($1,$2) as deleted',[id,value]);
const selectPublic = () => rows('select id from public.property_listings order by id');
const session = async (role,claims) => {
  await sql(`reset role; set role ${role}`);
  await rows("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
};
try {
  await sql(`create role anon; create role authenticated; create role service_role; create schema auth;
    grant usage on schema auth to anon, authenticated;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table public.property_listings (id uuid primary key, user_id uuid, title text,
      description text, price numeric, currency text, property_type text, address text,
      city text, district text, latitude numeric, longitude numeric, images text[],
      created_at timestamptz, last_verified_at timestamptz, contact_name text,
      contact_phone text, contact_email text);
    grant select (id) on public.property_listings to anon;`);
  await apply('025_harden_authenticated_listing_privacy');
  await apply('028_listing_closed_at');
  await apply('029_listing_rent_and_audit');
  await db.query("insert into public.property_listings(id,title,closed_at,images) values ($1,'Synthetic open',null,array['fixture.png']),($2,'Synthetic closed','2026-01-02Z',array['fixture.png'])",[open,closed]);
  await sql(`create table public.pf_listing_verifications (
    id uuid primary key, listing_id uuid, tier text, listing_scope text, verified_at timestamptz,
    transaction_type text, legal_display jsonb, tenant_method text);
    alter table public.pf_listing_verifications enable row level security;`);
  const m1 = await readFile(new URL('../docs/platform/apply-m1.sql', import.meta.url),'utf8');
  const start = 'create function public.pf_verification_is_visible(';
  const end = 'grant select on public.pf_public_listing_verifications_h1 to anon, authenticated;';
  assert.ok(m1.includes(start) && m1.includes(end));
  await sql(m1.slice(m1.indexOf(start), m1.indexOf(end) + end.length));
  await db.query("insert into public.pf_listing_verifications (id,listing_id,tier,verified_at) values ($1,$2,'owner_listed',now())",[actor,open]);
  const platformPublic = () => rows('select listing_id as id from public.pf_public_listing_verifications_h1');
  await apply('033_admin_restore_listing');
  await session('anon',{});
  assert.deepEqual(await selectPublic(),[{id:open}]);
  assert.deepEqual(await platformPublic(),[{id:open}]);
  await assert.rejects(listingChange(open,true),{code:'42501'});
  await assert.rejects(rows('select admin_deleted_at from public.property_listings'),{code:'42501'});
  await session('authenticated',{sub:actor,user_metadata:{role:'admin'}});
  await assert.rejects(listingChange(open,true),{code:'42501'});
  await session('authenticated',{sub:actor,app_metadata:{role:'admin'}});
  const adminRows = () => rows('select id, admin_deleted_at is not null as deleted, closed_at::date::text as closed, images from public.admin_list_property_listings() order by id');
  const baseline = await adminRows();
  assert.deepEqual(await listingChange(open,true),[{deleted:true}]);
  assert.deepEqual(await listingChange(open,true),[{deleted:true}]);
  assert.deepEqual(await listingChange(closed,true),[{deleted:true}]);
  assert.deepEqual((await adminRows()).map(row => row.deleted),[true,true]);
  await assert.rejects(rows('select public.admin_set_listing_closed($1,false)',[open]),{code:'23514'});
  await session('anon',{});
  assert.deepEqual(await selectPublic(),[]);
  assert.deepEqual(await platformPublic(),[]);
  await session('authenticated',{sub:actor,app_metadata:{role:'admin'}});
  assert.deepEqual(await listingChange(open,false),[{deleted:false}]);
  assert.deepEqual(await listingChange(open,false),[{deleted:false}]);
  assert.deepEqual(await listingChange(closed,false),[{deleted:false}]);
  assert.deepEqual(await adminRows(),baseline);
  assert.deepEqual((await rows('select action from public.listing_state_audit order by id')).map(row=>row.action),['archive','archive','restore','restore']);
  await session('anon',{});
  assert.deepEqual(await selectPublic(),[{id:open}]);
  assert.deepEqual(await platformPublic(),[{id:open}]);
  await sql('reset role');
  console.log('PASS', (await rows('show server_version'))[0].server_version, 'public reads, admin/anon/ordinary roles, legacy reopen, idempotence, open and closed restore, photo and audit retention');
} finally { await db.close(); }
