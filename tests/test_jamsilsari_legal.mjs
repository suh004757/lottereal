import test from 'node:test';
import assert from 'node:assert/strict';
import {legalFacts, tenantLabel} from '../public/jamsilsari/js/legalListing.mjs';
const good={location:'합성 주소',area:52.5,use:'공동주택',total_floors:8,floor:2,move_in:'즉시',rooms:2,baths:1,approved_on:'2020-02-29',parking:0,fee:0,fee_basis:'관리비 없음',direction:'남향',direction_basis:'거실',deposit:1000,rent:80};
test('zero parking/fee are real values; price, fee basis and directions are visible',()=>{
  const facts=Object.fromEntries(legalFacts(good,'월세'));
  assert.equal(facts['관리비'],'0만원 · 관리비 없음'); assert.equal(facts['방향'],'남향 · 거실 기준');
  assert.equal(Object.fromEntries(legalFacts({...good,direction_basis:'거실 기준'},'월세'))['방향'],'남향 · 거실 기준');
  assert.equal(facts['거래예정가격'],'보증금 1,000만원 · 월 80만원');
});
test('block incomplete, ambiguous and unknown terms',()=>{
  for(const patch of [{rent:null},{area:'52'},{approved_on:'2026-02-31'},{fee_basis:' '},{location:'미확인'},{direction_basis:null},{price:300}]) assert.equal(legalFacts({...good,...patch},'월세'),null);
  assert.equal(legalFacts(good,'단기임대'),null);
});
test('only known and confirmed tenant methods are recognized',()=>{
  assert.deepEqual(tenantLabel('assignment'),['지금 계약을 이어받는 집','집주인 동의 확인']);
  assert.equal(tenantLabel('toString'),null);
});

import {publicationPayload} from '../public/js/adminPublicationForm.mjs';
test('family form blocks tenant submission until required evidence exists',()=>{
 const data=new Map([...Object.entries(good).map(([k,v])=>[k,String(v)]),['intake_channel','전화'],['authority','합성'],['requested_on','2025-01-01'],['advertising_terms','합성'],['office_verified','on'],['tenant_method','new_lease'],['landlord_instruction','on'],['price_confirmed','on']]);
 const context={listingId:'fixture',tier:'tenant_listed',tx:'월세'};
 assert.equal(publicationPayload(data,context),null);
 data.set('move_in_confirmed','on');
 assert.equal(publicationPayload(data,context).tenant_method,'new_lease');
 data.set('rent','');
 assert.equal(publicationPayload(data,context),null);
});
