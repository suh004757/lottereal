// Disposable PostgreSQL through the same binaries and node-postgres as 072.
import assert from 'node:assert/strict';
import {execFile,execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const {Client} = createRequire(import.meta.url)(process.env.PG_TEST_NODE_PG || 'pg');
const bin = process.env.PG_TEST_BIN || '';
const dir = mkdtempSync(join(tmpdir(),'pg073-'));
const data = join(dir,'data');
const port = 54723;
const pg = (name,...args) => execFileSync(bin ? join(bin,name) : name,args,{stdio:['ignore','ignore','inherit']});
const connect = async () => {
  const db = new Client({host:dir,port,database:'postgres',user:'fixture',statement_timeout:10000});
  await db.connect(); return db;
};
const file = path => readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const AD = id(731), CUSTOM = id(732), SAME = id(733), OWN = id(734);
const oldRef = '90000001', newRef = '90000002', customRef = '90000003', sameRef = '90000004';
const draftRef = '90000005', noUnitRef = '90000006', draftRenew = '90000007';
const privateRoom = 'A765432', photo = 'synthetic-photo';
const cli = promisify(execFile);
const cliPath = fileURLToPath(new URL('./ad_sync.py',import.meta.url));
const envPath = join(dir,'unused.env');
let started, db, service, bridge;
let passed = 0;
const check = (name) => { passed++; console.log(`ok ${passed} - ${name}`); };
try {
  pg('initdb','-D',data,'-U','fixture','-A','trust','--locale=C','-E','UTF8');
  pg('pg_ctl','-D',data,'-l',join(dir,'pg.log'),'-o',`-h '' -p ${port} -k ${dir}`,'-w','start');
  started = true;
  db = await connect(); service = await connect();
  const row = async (sql,params) => (await db.query(sql,params)).rows[0];
  const migration = (mode,n,suffix) => db.query(file(`docs/platform/${mode}-${n}-${suffix}.sql`));
  const migration073 = mode => migration(mode,'073','ad-sync');
  await db.query(file('tests/imported_ad_071_db_bootstrap.sql'));
  // Replace the lightweight fixture validators with the shipped 060 definitions.
  const importSql = file('docs/platform/apply-060-imported-listings.sql');
  const first = importSql.indexOf('create function public.pf_import_value_has_private(');
  assert.ok(first >= 0);
  await db.query(importSql.slice(first,importSql.indexOf('create table public.pf_imported_listings')).replaceAll('create function','create or replace function'));
  await db.query(`alter table public.property_listings add column created_at timestamptz default now();
    alter table public.pf_imported_listings add unique(source,source_ref);`);
  await migration('apply','052','owner-check');
  await migration('apply','069','brokered-home-deals');
  await migration('apply','070','public-past-ads');
  await migration('apply','071','imported-ad-publication');
  await migration('apply','072','listing-number');
  await db.query(file('tests/deal_070_db_keep.sql'));
  await migration073('apply'); await migration073('verify'); await migration073('apply'); await migration073('verify');
  check('apply, verify, idempotent migration');

  const days = await row(`select (current_date-4)::text as old,(current_date-2)::text as new,
    (current_date+7)::text as old_end,(current_date+17)::text as new_end,(current_date+1)::text as move`);
  const legal = {transaction_type:'월세',location:'잠실동 9999-1',building_dong:'101동',use:'아파트',area:59,
    floor_band:'중층',total_floors:39,move_in:'즉시',rooms:2,baths:1,approved_on:'2020-01-24',parking:10,
    parking_basis:'건축물대장상 총',fee:12,fee_basis:'정액 관리비',fee_unitemized:true,direction:'남향',
    direction_basis:'거실 기준',deposit:5000,rent:100};
  const actor = id(739);
  await db.query('insert into auth.users(id) values($1)',[actor]);
  await db.query(`select set_config('request.jwt.claim.sub',$1,false),
    set_config('request.jwt.claims','{"app_metadata":{"role":"admin"}}',false)`,[actor]);
  for (const [listing,ref,lot,unit] of [[AD,oldRef,1,privateRoom],[CUSTOM,customRef,2,'8844'],[SAME,sameRef,3,null]]) {
    const address = `잠실동 9999-${lot}`;
    const facts = {address,transaction_type:'월세',source_registered_on:days.old,source_expires_on:days.old_end,
      deposit:5000,rent:100,fee:120000,move_in:'즉시',floor:23};
    const {updated_at} = await row(`insert into public.pf_imported_listings(id,source_ref,facts,unit_note)
      values($1,$2,$3,$4) returning updated_at::text`,[listing,ref,facts,unit]);
    await db.query('set role authenticated');
    await db.query('select public.pf_admin_publish_imported_ad($1,$2,$3)',[listing,{...legal,location:address},updated_at]);
    await db.query('reset role');
  }
  await db.query('update public.property_listings set images=array[$1] where id=$2',[photo,AD]);
  await db.query("update public.property_listings set description='별도 작성 설명' where id=$1",[CUSTOM]);
  await db.query("insert into public.property_listings(id,address) values($1,'삼전동 9999-1')",[OWN]);
  await db.query(`insert into public.pf_imported_ad_field_provenance(imported_listing_id,field,source,observed_at)
    select $1,f,'register',clock_timestamp() from unnest(array['area','floor','approved_on','total_floors','parking']) f`,[AD]);
  const history = async () => (await db.query('select * from public.pf_public_past_ads() order by 1,2,3')).rows;
  const number = listing => row('select listing_number,registered_on from public.pf_public_listing_numbers where listing_id=$1',[listing]);
  const past = await history(); assert.ok(past.length>0);
  const ownedNumber = await number(OWN);
  const initialListingNumber = await number(AD);
  const checked = await row('select ad_checked_at::text,count(*) over() as n from public.pf_imported_ad_publications where listing_id=$1',[AD]);

  // Local-only, deliberately tiny REST adapter: the real CLI and HTTP helper talk to the real DB as service_role.
  // No env files, network database or operations credentials are read.
  const fixtureKey = randomUUID();
  await service.query('set role service_role');
  bridge = createServer(async (req,res) => {
    res.setHeader('Content-Type','application/json');
    try {
      assert.equal(req.headers.apikey,fixtureKey);
      assert.equal(req.method,'POST');
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) body += chunk;
      const p = JSON.parse(body);
      const result = req.url === '/rest/v1/rpc/pf_ad_sync_snapshot' ?
        await service.query('select public.pf_ad_sync_snapshot($1,$2) as value',[p.p_source,p.p_units]) :
        req.url === '/rest/v1/rpc/pf_ad_sync_apply' ?
          await service.query('select public.pf_ad_sync_apply($1,$2,$3) as value',[p.p_plan,p.p_only,p.p_commit]) : null;
      assert.ok(result);
      res.end(JSON.stringify(result.rows[0].value));
    } catch (error) {
      res.statusCode = 400;
      res.end(JSON.stringify({code:error.code,message:error.message}));
    }
  });
  await new Promise(resolve => bridge.listen(0,'127.0.0.1',resolve));
  const env = {PATH:process.env.PATH,LANG:'C.UTF-8',SUPABASE_URL:`http://127.0.0.1:${bridge.address().port}`,
    SUPABASE_SERVICE_ROLE_KEY:fixtureKey};
  const run = async args => JSON.parse((await cli('python3',[cliPath,'--env-file',envPath,...args],{env})).stdout);
  const make = async (name,ads,opts={}) => {
    const input = join(dir,`${name}-input.json`), output = join(dir,`${name}-plan.json`);
    writeFileSync(input,JSON.stringify({source:'직방',observed_at:new Date().toISOString(),scope:'all_active',declared_total:ads.length,ads,...opts}),{mode:0o600});
    await run(['plan','--input',input,'--out',output]);
    const text = readFileSync(output,'utf8');
    assert.ok(!text.includes(privateRoom));
    return {plan:JSON.parse(text),input,output};
  };
  const apply = async (plan,only,commit=true) => (await service.query('select public.pf_ad_sync_apply($1,$2,$3) as value',[plan,only,commit])).rows[0].value;
  const ad = (ref,lot,plus={}) => ({ref,address:`잠실동 9999-${lot}`,building_dong:'101동',transaction_type:'월세',...plus});
  const main = await make('main',[
    ad(newRef,1,{unit:privateRoom,registered_on:days.new,expires_on:days.new_end,deposit:5500,rent:115,fee:135005,
      move_in:days.move,area:61,floor:17,approved_on:'2021-01-02',total_floors:38,parking:9}),
    ad(customRef,2,{rent:110}),ad(sameRef,3),
    ad(draftRef,4,{unit:privateRoom,title:'기록하지 않는 제목',name:'기록하지 않는 이름',phone:'기록하지 않는 전화',note:'기록하지 않는 메모'}),
    ad(noUnitRef,5,{building_dong:null})]);
  const byRef = Object.fromEntries(main.plan.items.map(item => [item.ref,item]));
  assert.deepEqual(main.plan.counts,{renewed:1,changed:2,same:1,new:2});
  assert.deepEqual(byRef[newRef].register_diff.floor,{ad:17,site:'중층'});
  assert.deepEqual(Object.keys(byRef[newRef].register_diff).sort(),['approved_on','area','floor','parking','total_floors']);
  assert.equal(byRef[noUnitRef].reason,'호수 미확인');
  assert.ok(!JSON.stringify(main.plan).includes('기록하지'));
  check('CLI plan from service snapshot, classifications, masked unit and register differences');

  const before = await row('select public.pf_ad_sync_version() as version');
  const applyCLI = ['apply','--plan',main.output,'--input',main.input,'--only','renewed,changed,same,new'];
  let preview;
  await assert.rejects(run(applyCLI),error => {
    assert.equal(error.code,1); preview = JSON.parse(error.stdout); return true;
  });
  assert.deepEqual(preview.items.map(r => r.status),['would_apply','failed','would_apply','would_apply','would_apply']);
  assert.match(preview.items[1].reason,/071/);
  assert.equal(preview.committed,false);
  assert.deepEqual(await row('select public.pf_ad_sync_version() as version'),before);
  assert.equal((await row('select count(*)::int as count from public.pf_ad_sync_runs')).count,0);
  check('dry-run validates both branches without writes');

  // Force a failure after earlier operations on the same item have already written, to test the subtransaction.
  await db.query(`create function public.pf_ad_sync_fixture_failure() returns trigger language plpgsql as $$
    begin if new.facts->>'rent'='111' then raise exception '시험용 DB 원문 오류'; end if; return new; end $$;
    create trigger pf_ad_sync_fixture_failure after update on public.pf_imported_listings
    for each row execute function public.pf_ad_sync_fixture_failure();`);
  // Trigger creation alone does not change inventory; accept the plan and seal its first result.
  let receipt;
  await assert.rejects(run([...applyCLI,'--commit']),error => {
    assert.equal(error.code,1); receipt = JSON.parse(error.stdout); return true;
  });
  assert.deepEqual(receipt.items.map(r => r.status),['applied','failed','applied','applied','applied']);
  assert.equal(receipt.actor,'ad_sync');
  assert.equal(receipt.items[0].changes.fee.after,135005);
  assert.equal(receipt.items[0].changes.fee.before,120000);
  assert.deepEqual(await apply(main.plan,['missing']),receipt);
  assert.equal((await row('select count(*)::int as count from public.pf_ad_sync_runs')).count,1);
  assert.ok(!JSON.stringify(receipt).includes(privateRoom));
  check('commit, mixed results, and exact same-plan-id replay even with another filter');

  const final = await row(`select l.images,l.description,l.price::int,l.deposit::int,l.monthly_rent::int,
    l.created_at=(($2::date)::timestamp at time zone 'Asia/Seoul') created_ok,
    a.current_ad_ref,a.ad_ends_on::text,a.ad_checked_at::text,a.stage,a.published_facts,v.legal_display,i.source_ref,i.facts,i.unit_note
    from public.property_listings l join public.pf_imported_ad_publications a on a.listing_id=l.id
    join public.pf_listing_verifications v on v.id=a.verification_id join public.pf_imported_listings i on i.id=a.imported_listing_id
    where l.id=$1`,[AD,days.new]);
  assert.deepEqual([final.price,final.deposit,final.monthly_rent],[115,5500,115]);
  assert.deepEqual(final.images,[photo]); assert.equal(final.unit_note,privateRoom); assert.ok(final.created_ok);
  assert.equal(final.current_ad_ref,newRef); assert.equal(final.source_ref,newRef);
  assert.equal(final.ad_ends_on,days.new_end);
  assert.equal(final.facts.source_registered_on,days.new); assert.equal(final.facts.source_expires_on,days.new_end);
  assert.equal(final.stage,'ad_unconfirmed'); assert.notEqual(final.ad_checked_at,checked.ad_checked_at);
  for (const values of [final.published_facts,final.legal_display]) {
    assert.equal(values.rent,115); assert.equal(values.deposit,5500); assert.equal(values.fee,13.5005); assert.equal(values.move_in,days.move);
    assert.equal(values.floor_band,'중층'); assert.ok(!Object.hasOwn(values,'floor'));
    assert.equal(values.area,59); assert.equal(values.total_floors,39); assert.equal(values.approved_on,'2020-01-24'); assert.equal(values.parking,10);
  }
  assert.match(final.description,/관리비 13\.5005만원/); assert.ok(final.description.includes(days.move));
  assert.match(final.description,/층 중층\/39층/); assert.equal(final.facts.floor,23);
  assert.equal((await row('select count(*)::int as n from public.pf_imported_ad_field_provenance where imported_listing_id=$1',[AD])).n,5);
  await db.query('set role anon');
  assert.equal((await row('select publication_stage from public.pf_public_listing_verifications_h1 where listing_id=$1',[AD])).publication_stage,'ad_unconfirmed');
  assert.deepEqual(initialListingNumber,{listing_number:oldRef,registered_on:days.old});
  assert.deepEqual(await number(AD),{listing_number:newRef,registered_on:days.new});
  assert.deepEqual(await number(OWN),ownedNumber);
  assert.equal(await row('select listing_id from public.pf_public_listing_numbers where search_key=$1',[oldRef]),undefined);
  await db.query('reset role');
  assert.equal(await row('select serial from public.pf_listing_number_ledger where listing_id=$1',[AD]),undefined);
  assert.deepEqual(await history(),past);
  check('one listing/photo, both price tuples, 071 copy, register floor-band, 070 history and 072 date/ledger');

  const drafts = (await db.query('select id,source_ref,status,unit_note,listing_id from public.pf_imported_listings where source_ref=any($1) order by source_ref',[[draftRef,noUnitRef]])).rows;
  assert.deepEqual(drafts.map(r => [r.source_ref,r.status,r.unit_note,r.listing_id]),[[draftRef,'waiting',privateRoom,null],[noUnitRef,'waiting',null,null]]);
  assert.equal(await row('select id from public.property_listings where id=$1',[drafts[0].id]),undefined);
  const changedCustom = await row('select monthly_rent::int from public.property_listings where id=$1',[CUSTOM]);
  assert.deepEqual(changedCustom,{monthly_rent:100});
  assert.equal((await row('select ad_checked_at::text from public.pf_imported_ad_publications where listing_id=$1',[SAME])).ad_checked_at,
    (await row('select observed_at::text from public.pf_ad_sync_runs where plan_id=$1',[main.plan.plan_id])).observed_at);
  const currentBefore = await row('select to_jsonb(l) as l,to_jsonb(v) as v from public.property_listings l join public.pf_listing_verifications v on v.listing_id=l.id where l.id=$1',[SAME]);
  const failRef = '90000008', failRoom = '8855';
  await db.query('update public.pf_imported_listings set unit_note=$1 where id=$2',[failRoom,SAME]);
  const failure = await make('failure',[
    ad(failRef,3,{unit:failRoom,rent:111,registered_on:days.new,expires_on:days.new_end}),
    ad(draftRenew,4,{unit:privateRoom,registered_on:days.new,expires_on:days.new_end})]);
  const failureResult = await apply(failure.plan,['changed','renewed','missing']);
  assert.equal(failureResult.items[0].status,'failed'); assert.equal(failureResult.items[0].reason,'반영할 수 없습니다. 매물 상태를 확인해 주세요.');
  assert.equal(failureResult.items[1].status,'applied'); assert.ok(failureResult.items.some(r => r.status==='review'));
  assert.deepEqual(await row('select to_jsonb(l) as l,to_jsonb(v) as v from public.property_listings l join public.pf_listing_verifications v on v.listing_id=l.id where l.id=$1',[SAME]),currentBefore);
  assert.equal((await row('select facts->>\'rent\' as rent from public.pf_imported_listings where id=$1',[SAME])).rent,'100');
  assert.equal((await row('select source_ref from public.pf_imported_listings where id=$1',[SAME])).source_ref,sameRef);
  assert.equal(await row('select source_ref from public.pf_ad_sync_old_refs where imported_id=$1',[SAME]),undefined);
  assert.equal((await row('select source_ref from public.pf_imported_listings where id=$1',[drafts[0].id])).source_ref,draftRenew);
  assert.ok((await row('select closed_at is null as open from public.property_listings where id=$1',[AD])).open);
  check('private drafts, same confirmation, missing review and actual mid-item rollback with later success');

  const historical = await make('historical',[ad(oldRef,1),ad(draftRef,4)]);
  assert.ok(historical.plan.items.slice(0,2).every(r => r.kinds[0]==='conflict' && /이전/.test(r.reason)));
  const old = await make('old',[],{observed_at:'2025-01-01T00:00:00+09:00'});
  await assert.rejects(apply(old.plan,['missing']),{code:'P7302'});
  const stale = await make('stale',[ad(newRef,1)]);
  await db.query('begin');
  try {
    await db.query('update public.property_listings set images=images where id=$1',[AD]);
    await assert.rejects(apply(stale.plan,['same']),{code:'55P03'});
  } finally { await db.query('rollback'); }
  await db.query('update public.property_listings set images=images where id=$1',[AD]);
  await assert.rejects(apply(stale.plan,['same']),{code:'P7304'});
  await migration073('verify');
  for (const role of ['anon','authenticated']) {
    await db.query(`set role ${role}`);
    await assert.rejects(db.query("select public.pf_ad_sync_snapshot('직방',null)"),{code:'42501'});
    await assert.rejects(db.query("select public.pf_ad_sync_apply('{}',array['same'],false)"),{code:'42501'});
    await assert.rejects(db.query('select * from public.pf_ad_sync_runs'),{code:'42501'});
    await db.query('reset role');
  }
  await assert.rejects(service.query('select * from public.pf_ad_sync_old_refs'),{code:'42501'});
  check('historical refs, old/stale/contention rejections and actual role denial');

  // Simulate a legacy published import with neither private identity field populated.
  await db.query('update public.pf_imported_listings set unit_note=null where id=$1',[SAME]);
  await db.query("update public.pf_imported_ad_publications set published_facts=(published_facts-'building_dong') where listing_id=$1",[SAME]);
  const learnRoom = 'B654321', learnBuilding = '707동', learnedRef = '90000009';
  const sameAd = ad(sameRef,3,{unit:learnRoom,building_dong:learnBuilding,move_in:'즉시 입주 가능'});
  const learn = await make('learn',[sameAd]);
  const learning = learn.plan.items[0];
  assert.deepEqual(learning.kinds,['same']);
  assert.deepEqual(learning.learn,['unit','building_dong']);
  assert.equal(learning.unit,'***'); assert.equal(learning.building_dong,'***');
  const noLeak = value => {
    const text = JSON.stringify(value);
    assert.ok(!text.includes(learnRoom)); assert.ok(!text.includes(learnBuilding));
  };
  noLeak(learning);
  const learnArgs = ['apply','--plan',learn.output,'--only','same'];
  const runsBefore = (await row('select count(*)::int as count from public.pf_ad_sync_runs')).count;
  await assert.rejects(run([...learnArgs,'--commit']),error => {
    assert.equal(error.code,2); assert.match(error.stderr,/--input/); noLeak(error.stderr); return true;
  });
  await assert.rejects(apply(learn.plan,['same']),error => {
    assert.equal(error.message,'AD_SYNC_ORIGINAL_INPUT_REQUIRED'); noLeak(error.message); return true;
  });
  const learnPreview = await run([...learnArgs,'--input',learn.input]);
  noLeak(learnPreview);
  assert.equal(learnPreview.items[0].status,'would_apply');
  assert.equal((await row('select unit_note from public.pf_imported_listings where id=$1',[SAME])).unit_note,null);
  assert.equal((await row('select count(*)::int as count from public.pf_ad_sync_runs')).count,runsBefore);
  const learnt = await run([...learnArgs,'--input',learn.input,'--commit']);
  assert.deepEqual(learnt.items[0].learn,['unit','building_dong']); noLeak(learnt);
  assert.deepEqual(await row(`select i.unit_note,d.building_dong from public.pf_imported_listings i
    join public.pf_ad_sync_drafts d on d.imported_id=i.id where i.id=$1`,[SAME]),{unit_note:learnRoom,building_dong:learnBuilding});
  noLeak(await row('select result from public.pf_ad_sync_runs where plan_id=$1',[learn.plan.plan_id]));
  await db.query('set role anon');
  noLeak(await row(`select to_jsonb(l) as listing,to_jsonb(v) as verification,to_jsonb(n) as number
    from public.property_listings l join public.pf_public_listing_verifications_h1 v on v.listing_id=l.id
    join public.pf_public_listing_numbers n on n.listing_id=l.id where l.id=$1`,[SAME]));
  for (const sql of ['select unit_note from public.pf_imported_listings','select building_dong from public.pf_ad_sync_drafts',
    "select public.pf_ad_sync_snapshot('직방',null)"]) {
    await assert.rejects(db.query(sql),error => { assert.equal(error.code,'42501'); noLeak(error.message); return true; });
  }
  await db.query('reset role');
  const wrongRoom = await make('wrong-room',[{...sameAd,unit:'B654322'}]);
  assert.deepEqual(wrongRoom.plan.items[0].kinds,['conflict']);
  assert.equal(wrongRoom.plan.items[0].learn,undefined);
  const differentUnit = await make('different-unit',[{...sameAd,ref:learnedRef,unit:'B654322'}]);
  assert.deepEqual(differentUnit.plan.items[0].kinds,['new']);
  const afterLearning = await make('after-learning',[{...sameAd,ref:learnedRef,registered_on:days.new,expires_on:days.new_end}]);
  assert.deepEqual(afterLearning.plan.items[0].kinds,['renewed']);
  assert.equal(afterLearning.plan.items[0].id,SAME);
  const renewal = await apply(afterLearning.plan,['renewed']);
  assert.equal(renewal.items[0].status,'applied'); noLeak(renewal);
  assert.equal((await number(SAME)).listing_number,learnedRef);
  check('learn masked identity from same number, preserve privacy and renew only matching unit');

  const draftId = drafts[1].id;
  await db.query(`update public.pf_imported_listings set facts=facts||'{"move_in":"확인 전","fee":"관리비 확인 중"}' where id=$1`,[draftId]);
  const legacy = await make('legacy-terms',[ad(noUnitRef,5,{building_dong:null,move_in:'2027년 1월 29일 이후',fee:91500})]);
  assert.deepEqual(legacy.plan.items[0].changes,{move_in:{before:'확인 전',after:'2027-01-29'},fee:{before:'관리비 확인 중',after:91500}});
  assert.equal((await apply(legacy.plan,['changed'])).items[0].status,'applied');
  const equivalent = await make('legacy-equivalent',[ad(noUnitRef,5,{building_dong:null,move_in:'2027년 1월 29일'})]);
  assert.deepEqual(equivalent.plan.items[0].kinds,['same']);
  const immediate = await make('public-immediate',[ad(newRef,1,{move_in:'즉시입주가능'})]);
  assert.deepEqual(immediate.plan.items[0].changes.move_in,{before:days.move,after:'즉시입주'});
  assert.equal((await apply(immediate.plan,['changed'])).items[0].status,'applied');
  assert.equal((await row("select legal_display->>'move_in' as move_in from public.pf_listing_verifications where listing_id=$1",[AD])).move_in,'즉시');
  check('legacy draft values replaced; equivalent dates skipped; canonical immediate respects 071');

  await migration073('rollback'); await migration073('rollback');
  assert.equal((await row("select to_regprocedure('public.pf_ad_sync_apply(jsonb,text[],boolean)') as f")).f,null);
  assert.deepEqual(await number(AD),{listing_number:newRef,registered_on:days.new});
  assert.deepEqual(await history(),past);
  await migration073('apply'); await migration073('verify');
  assert.deepEqual(await apply(main.plan,['new']),receipt);
  assert.equal((await row('select count(*)::int as count from public.pf_ad_sync_runs')).count,6);
  check('rollback and reapply retain receipts, accepted values, old refs and 070/072');
  if (process.env.PG_TEST_PRINT_PLAN === '1') {
    console.log(JSON.stringify({source:main.plan.source,counts:main.plan.counts,item:byRef[newRef]}));
  }
  console.log(`073 PostgreSQL: ${passed} scenarios passed`);
} finally {
  if (bridge) await new Promise(resolve => bridge.close(resolve));
  await Promise.allSettled([db?.end(),service?.end()]);
  if (started) spawnSync(bin ? join(bin,'pg_ctl') : 'pg_ctl',['-D',data,'-m','fast','-w','stop'],{stdio:'ignore'});
  rmSync(dir,{recursive:true,force:true});
}
