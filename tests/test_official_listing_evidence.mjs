import assert from 'node:assert/strict';
import test from 'node:test';

import {officialEvidenceForFact,separateVerifiedTotalFloors} from '../public/jamsilsari/js/officialListingEvidence.mjs';
import {browseRepository} from '../public/jamsilsari/js/platformListings.mjs';
import {JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION} from '../public/jamsilsari/js/publicVerification.mjs';

const official = checked_on => ({source:'국토교통부 건축물대장',checked_on});

test('detail evidence is field-specific and accepts only the server projection shape', () => {
  const evidence = {use:official('2026-12-28'),approved_on:official('2026-12-27'),parking:official('2026-12-26')};
  assert.deepEqual(officialEvidenceForFact('용도',evidence,{}),{
    field:'use',source:'국토교통부 건축물대장',checkedOn:'2026-12-28',
  });
  assert.equal(officialEvidenceForFact('전용면적',evidence,{}),null,'unit-derived fields are never badged');
  assert.equal(officialEvidenceForFact('층수',evidence,{}),null,'a combined floor line must not imply unit evidence');
  assert.equal(officialEvidenceForFact('주차대수',evidence,{parking_basis:'세대당'}),null);
  assert.equal(officialEvidenceForFact('주차대수',evidence,{parking_basis:'건축물대장상 총'})?.checkedOn,'2026-12-26');
});

test('browser-shaped claims and malformed dates fail closed', () => {
  for (const item of [
    {source:'직원 확인',checked_on:'2026-12-28'},
    {source:'국토교통부 건축물대장',checked_on:'2026-12-28',unit:'301호'},
    official('2026-02-30'),
  ]) assert.equal(officialEvidenceForFact('용도',{use:item},{}),null);
});

test('public verification asks only for safe evidence and never a unit identifier', () => {
  const fields = JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION.split(',');
  assert.ok(fields.includes('official_field_evidence'));
  assert.equal(fields.includes('verification_evidence'),false);
  assert.equal(fields.some(field => /unit|호수/i.test(field)),false);
});

test('building evidence never attaches to the actual or combined floor', () => {
  const evidence = {total_floors:official('2026-12-28')}, display = {total_floors:8};
  for (const floor of ['지하 1층','저층']) {
    const facts = [['층수',`${floor} / 총 8층`]];
    assert.equal(separateVerifiedTotalFloors(facts,{},display),facts);
    const split = separateVerifiedTotalFloors(facts,evidence,display);
    assert.deepEqual(split,[['해당 층',floor],['총층수','8층']]);
    assert.deepEqual(split.map(([label]) => officialEvidenceForFact(label,evidence,display)?.field),[undefined,'total_floors']);
    assert.equal(officialEvidenceForFact('층수',evidence,display),null);
  }
});

test('list and detail use the legacy projection only when the evidence column is missing', async () => {
  const id = '10000000-0000-4000-8000-000000000068';
  const row = {listing_id:id,tier:'owner_listed',verified_at:'2026-12-28T00:00:00Z',transaction_type:'매매',legal_display:{
    location:'가상검증동 9999-9999 A동',use:'아파트',area:40,price:100,floor:2,total_floors:8,rooms:2,baths:1,
    direction:'남향',direction_basis:'거실 기준',move_in:'즉시',approved_on:'2020-01-01',parking:0,fee:0,fee_basis:'관리비 없음',
  }};
  const missing = {code:'42703',message:'column official_field_evidence does not exist'};
  const unrelated = {code:'42703',message:'column legal_display does not exist'};
  const calls = [];
  let firstError = missing, retryError;
  const repo = browseRepository({from() {return {select(fields) {
    const args = []; const legacy = !fields.includes('official_field_evidence');
    return {order(...a){args.push(a);return this;},limit(...a){args.push(a);return this;},gt(...a){args.push(a);return this;},eq(...a){args.push(a);return this;},
      in(){return Promise.resolve({data:[{id}]});},
      maybeSingle(){calls.push([legacy,args]);return {data:row,error:legacy ? retryError : firstError};},
      then(resolve){calls.push([legacy,args]);resolve({data:args.length === 3 ? [] : [row],error:legacy ? retryError : firstError});},
    };
  }};}});
  assert.deepEqual((await repo.all()).verifications,[row]);
  assert.deepEqual(await repo.fetchVerification(id),row);
  assert.deepEqual(calls,[[false,[['listing_id'],[100]]],[true,[['listing_id'],[100]]],
    [true,[['listing_id'],[100],['listing_id',id]]],
    [false,[['listing_id',id]]],[true,[['listing_id',id]]]]);
  firstError = unrelated;
  await assert.rejects(repo.fetchVerification(id),error => error === unrelated);
  assert.equal(calls.length,6);
  firstError = missing;
  retryError = {code:'42501',message:'permission denied'};
  await assert.rejects(repo.all(),error => error === retryError);
  assert.equal(calls.length,8);
});