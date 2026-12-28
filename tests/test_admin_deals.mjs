import test from 'node:test';
import assert from 'node:assert/strict';
import {filterDealGroups, isPublicDeal, judgeDealArgs, normalizeDealGroups} from '../public/js/adminDeals.mjs';

const ad = {dong:'잠실동', lot:'9999-9999', deal_type:'전세'};
const groups = normalizeDealGroups([
  {id:'a',candidates:[{...ad,id:'old',advertised_on:'2025-12-02'},{...ad,id:'new',advertised_on:'2026-12-01'}]},
  {id:'b',candidates:[{...ad,id:'mid',lot:'9999-9998',advertised_on:'2026-11-01'}]},
]);

test('sorts by most recent ad and filters by the whole group', () => {
  assert.deepEqual(groups.map(g => g.id),['a','b']);
  assert.deepEqual(groups[0].candidates.map(c => c.id),['new','old']);
  assert.deepEqual(filterDealGroups(groups,{dong:'잠실동',year:'2025',dealType:'전세',lot:'９９９９ -９９９９'}),[groups[0]]);
});

test('both judgments send a snapshot of all candidates and the area is optional', () => {
  const snapshot = {p_group_id:'a',p_candidate_ids:['new','old'],p_area_band:null};
  assert.deepEqual(judgeDealArgs(groups[0],'ours',{deal_month:'2026-12',home_type:'아파트'}),{
    ...snapshot,p_status:'ours',p_deal_month:'2026-12-01',p_home_type:'아파트',
  });
  assert.deepEqual(judgeDealArgs(groups[0],'not_ours'),{
    ...snapshot,p_status:'not_ours',p_deal_month:null,p_home_type:null,
  });
});

test('public preview respects the Seoul month at a UTC month boundary', () => {
  const now = new Date('2026-09-30T15:00:00Z');
  assert.equal(isPublicDeal('2026-10',now),true);
  assert.equal(isPublicDeal('2023-11',now),true);
  assert.equal(isPublicDeal('2023-10',now),false);
  assert.equal(isPublicDeal('2026-11',now),false);
});
