import test from 'node:test';
import assert from 'node:assert/strict';
import {filterPastAdGroups,isPastAdHidden,normalizePastAdGroups,pastAdVisibilityArgs} from '../public/js/adminDeals.mjs';

const ad = {dong:'잠실동',lot:'9999-9999',deal_type:'전세',price_text:'5억'};
const groups = normalizePastAdGroups([
  {id:'a',status:'visible',active_excluded:false,visibility_version:'v2',candidates:[{...ad,id:'old',advertised_on:'2025-12-02'},{...ad,id:'new',advertised_on:'2026-12-01'}]},
  {id:'b',status:'not_ours',active_excluded:true,visibility_version:'v1',candidates:[{...ad,id:'mid',lot:'9999-9998',advertised_on:'2026-11-01'}]},
  {id:'c',status:'not_ours',hidden:false,active_excluded:false,visibility_version:'v3',candidates:[{...ad,id:'explicit',advertised_on:'2026-10-01'}]},
]);

test('normalizes newest ads first and honors explicit hidden before legacy status', () => {
  assert.deepEqual(groups.map(group => group.id),['a','b','c']);
  assert.deepEqual(groups[0].candidates.map(candidate => candidate.id),['new','old']);
  assert.equal(isPastAdHidden(groups[1]),true);
  assert.equal(isPastAdHidden(groups[2]),false);
});

test('filters the whole group with normalized Korean-width search', () => {
  assert.deepEqual(filterPastAdGroups(groups,{dong:'잠실동',year:'2025',dealType:'전세',search:'９９９９ -９９９９'}).map(group => group.id),['a']);
  assert.deepEqual(filterPastAdGroups(groups,{year:'2026',search:'5억'}).map(group => group.id),['a','b','c']);
});

test('visibility mutation matches the database RPC contract exactly', () => {
  assert.deepEqual(pastAdVisibilityArgs(groups[0],true),{p_group_id:'a',p_hidden:true,p_visibility_version:'v2'});
  assert.deepEqual(pastAdVisibilityArgs(groups[1],false),{p_group_id:'b',p_hidden:false,p_visibility_version:'v1'});
});

test('drops unusable groups rather than issuing writes without a version snapshot', () => {
  assert.deepEqual(normalizePastAdGroups([{id:'x',status:'visible',candidates:[ad]},{id:'y',visibility_version:'v',candidates:[]}]),[]);
  assert.deepEqual(normalizePastAdGroups(null),[]);
});
