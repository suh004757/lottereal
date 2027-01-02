import assert from 'node:assert/strict';
import test from 'node:test';
import {attachListingNumbers, findFormerListingNumbers, findPublicListingNumbers, listingNumberKey, listingNumberLabel, matchesListingNumber} from '../public/js/utils/listingNumber.mjs';
import {selectListings} from '../public/jamsilsari/js/platformListings.mjs';

const id = '00000000-0000-4000-8000-000000000072';
const own = {listing_id:id,listing_number:'삼전 3번',is_imported:false};
const ad = {...own,listing_number:'90000001',is_imported:true};

test('표시와 검색: 직방 번호는 그대로, 자체 번호는 동 이름과 일련번호', () => {
  assert.equal(listingNumberLabel(ad),'매물번호 90000001');
  assert.equal(listingNumberLabel(ad,true),'매물번호 90000001 (직방과 같은 번호)');
  assert.equal(listingNumberLabel(own,true),'매물번호 삼전 3번');
  for (const value of ['삼전 3번','삼전3','삼전\t3 번']) assert.ok(matchesListingNumber(own,value));
  for (const value of ['삼전 101호','삼전-3','삼전 03번']) assert.equal(listingNumberKey(value),'');
  assert.equal(listingNumberLabel({...own,listing_number:'삼전-3'}),'');
  assert.ok(matchesListingNumber(ad,'90000001'));
  assert.ok(!matchesListingNumber(ad,'9000000'));
  assert.equal(listingNumberLabel({...ad,listing_number:'090000001'}),'매물번호 090000001');
});

test('공개 번호만 연결하고, 072가 없는 DB에서는 기존 매물만 반환', async () => {
  const row = {id,title:'시험 매물'};
  const legacy = {from:() => ({select:() => ({in:() => ({error:{code:'PGRST205'}})})})};
  assert.deepEqual(await attachListingNumbers(legacy,[row]),[row]);
  assert.deepEqual(await findPublicListingNumbers(legacy,['90000001']),[]);
  const db = {from:view => ({select:fields => ({in:(key,values) => {
    assert.equal(view,'pf_public_listing_numbers');
    assert.equal(fields,'listing_id,listing_number,is_imported,registered_on');
    assert.deepEqual(values,key === 'listing_id' ? [id] : ['삼전:3']);
    return {data:[{...own,source_url:'private-fixture'}]};
  }})})};
  assert.deepEqual(await attachListingNumbers(db,[row]),[{...row,listing_number:own.listing_number,is_imported:false}]);
  const adDb = {from:() => ({select:() => ({in:() => ({data:[{...ad,registered_on:'2026-12-11'}]})})})};
  assert.equal((await attachListingNumbers(adDb,[row]))[0].ad_registered_on,'2026-12-11');
  assert.equal((await findPublicListingNumbers(db,['삼전3','삼전 3번'])).length,1);
});

test('직방 매물의 올린 날과 순서는 옮긴 날이 아니라 광고 등록일을 따른다', () => {
  const now = new Date('2026-12-29T12:00:00+09:00');
  const ids = [1,2,3].map(n => id.slice(0,-1)+n);
  const rows = ids.map((key,i) => ({id:key,ad_registered_on:['2026-12-11','2026-12-28',undefined][i]}));
  const shown = tier => selectListings(rows,ids.map(listing_id => ({listing_id,tier,verified_at:'2026-12-29T10:00:00+09:00',transaction_type:'전세'})),{now});
  assert.deepEqual(shown('ad_unconfirmed').map(row => row.id),[ids[2],ids[1],ids[0]]);
  assert.equal(shown('ad_unconfirmed')[2].status.verifiedAt,'2026-12-10T15:00:00.000Z');
  assert.ok(shown('site_visit').every(row => row.status.verifiedAt === '2026-12-29T01:00:00.000Z'));
});

test('다시 올린 광고의 옛 번호는 지금 공개된 집으로 이어지고, 097이 없으면 비운다', async () => {
  const asked = [];
  const db = rows => ({from:view => ({select:() => ({in:(key,values) => { asked.push([view,key,values]); return rows; }})})});
  const rows = {data:[{old_number:'90000001',listing_id:id},{old_number:'90000009',listing_id:id},{old_number:'90000002',listing_id:'x'}]};
  assert.deepEqual(await findFormerListingNumbers(db(rows),['90000001','90000001','90000002','삼전 3번']),
    [{listing_id:id,listing_number:'90000001',is_imported:true}]);
  assert.deepEqual(asked,[['pf_public_listing_old_numbers','old_number',['90000001','90000002']]]);
  assert.deepEqual(await findFormerListingNumbers(db({error:{code:'PGRST205'}}),['90000001']),[]);
  assert.deepEqual(await findFormerListingNumbers(db(rows),[]),[]);
});
