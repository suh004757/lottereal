import assert from 'node:assert/strict';
import test from 'node:test';
import {attachListingNumbers, findPublicListingNumbers, listingNumberKey, listingNumberLabel, matchesListingNumber} from '../public/js/utils/listingNumber.mjs';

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
    assert.equal(fields,'listing_id,listing_number,is_imported');
    assert.deepEqual(values,key === 'listing_id' ? [id] : ['삼전:3']);
    return {data:[{...own,source_url:'private-fixture'}]};
  }})})};
  assert.deepEqual(await attachListingNumbers(db,[row]),[{...row,listing_number:own.listing_number,is_imported:false}]);
  assert.equal((await findPublicListingNumbers(db,['삼전3','삼전 3번'])).length,1);
});
