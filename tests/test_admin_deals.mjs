import test from 'node:test';
import assert from 'node:assert/strict';
import {AREA_BANDS, HOME_TYPES, dealFilterOptions, dealProgress, filterDealGroups, judgeDealArgs, normalizeDealGroups, sanitizeCandidateImport} from '../public/js/adminDeals.mjs';

const groups = normalizeDealGroups([
  {id:'g1',status:'waiting',candidates:[
    {id:'c1',source:'zigbang',source_ref:'z-1',deal_type:'전세',price_text:'5억',dong:'잠실동',lot:'100-1',advertised_on:'2026-12-01'},
    {id:'c2',source:'dabang',source_ref:'d-1',deal_type:'전세',price_text:'5억',dong:'잠실동',lot:'100-1',advertised_on:'2025-12-02'},
  ]},
  {id:'g2',status:'ours',deal_month:'2026-11-01',home_type:'아파트',area_band:'전용 60~85㎡',candidates:[
    {id:'c3',source:'other',source_ref:'o-1',deal_type:'매매',price_text:'12억',dong:'송파동',lot:'20',advertised_on:'2026-11-03'},
  ]},
]);

test('deal review normalizes and filters whole server-side groups', () => {
  assert.equal(groups.length,2);
  assert.deepEqual(dealFilterOptions(groups),{dongs:['송파동','잠실동'],years:['2026','2025'],dealTypes:['매매','전세']});
  assert.deepEqual(filterDealGroups(groups,{dong:'잠실동',year:'2025',dealType:'전세'}).map(group => group.id),['g1']);
  assert.deepEqual(dealProgress(groups),{done:1,total:2,percent:50});
});

test('our deal requires month and canonical home type but keeps area optional', () => {
  assert.deepEqual(judgeDealArgs('g1','ours',{deal_month:'2026-12',home_type:'아파트',area_band:''}),{
    p_group_id:'g1',p_status:'ours',p_deal_month:'2026-12-01',p_home_type:'아파트',p_area_band:null,
  });
  assert.throws(() => judgeDealArgs('g1','ours',{deal_month:'',home_type:'아파트'}),/중개한 달/);
  assert.throws(() => judgeDealArgs('g1','ours',{deal_month:'2026-12',home_type:'연립주택'}),/집 종류/);
  assert.deepEqual(HOME_TYPES,['아파트','오피스텔','빌라','단독주택','상가주택']);
  assert.deepEqual(AREA_BANDS,['전용 40㎡ 미만','전용 40~60㎡','전용 60~85㎡','전용 85㎡ 초과']);
});

test('not ours sends no accidental deal facts', () => {
  assert.deepEqual(judgeDealArgs('g1','not_ours',{deal_month:'2026-12',home_type:'아파트',area_band:'전용 60~85㎡'}),{
    p_group_id:'g1',p_status:'not_ours',p_deal_month:null,p_home_type:null,p_area_band:null,
  });
});

test('candidate import rejects unrecognized fields and validates canonical values', () => {
  const sample = {source:'zigbang',source_ref:'a/1',deal_type:'월세',price_text:'1억 / 100',dong:'잠실동',lot:'산12-3',advertised_on:'2026-12-01'};
  const [row] = sanitizeCandidateImport([sample]);
  assert.throws(() => sanitizeCandidateImport([{...sample,phone:'not allowed'}]),/항목만/);
  assert.deepEqual(row,{source:'zigbang',source_ref:'a/1',deal_type:'월세',price_text:'1억 / 100',dong:'잠실동',lot:'산12-3',advertised_on:'2026-12-01'});
  assert.throws(() => sanitizeCandidateImport([{source:'광고 처',source_ref:'a 1',deal_type:'임대',price_text:'',dong:'강남동',lot:'주소',advertised_on:'2026-02-30'}]),/1번째 후보/);
});
