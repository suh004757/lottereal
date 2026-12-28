import test from 'node:test';
import assert from 'node:assert/strict';
import {legalFacts, memberLegalFacts, ownLegalFacts, tenantLabel} from '../public/jamsilsari/js/legalListing.mjs';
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

import {publicationFieldErrors, publicationPayload} from '../public/js/adminPublicationForm.mjs';
test('family form blocks tenant submission until required evidence exists',()=>{
 const data=new Map([...Object.entries(good).map(([k,v])=>[k,String(v)]),['intake_channel','전화'],['authority','합성'],['requested_on','2025-01-01'],['advertising_terms','합성'],['office_verified','on'],['tenant_method','new_lease'],['landlord_instruction','on'],['price_confirmed','on']]);
 const context={listingId:'fixture',tier:'tenant_listed',tx:'월세'};
 assert.equal(publicationPayload(data,context),null);
 data.set('move_in_confirmed','on');
 assert.equal(publicationPayload(data,context).tenant_method,'new_lease');
 data.set('rent','');
 assert.equal(publicationPayload(data,context),null);
});

test('own listings use the exact member disclosure rules while legacy rows still render',()=>{
  const enhanced={...good,location:'서울 송파구 잠실동 40',parking:1.2,parking_basis:'세대당',fee:25,fee_basis:'정액 관리비',fee_items:{공용:15,전기:6,수도:4}};
  assert.deepEqual(ownLegalFacts(enhanced,'월세'),memberLegalFacts(enhanced,'월세'));
  assert.equal(Object.fromEntries(ownLegalFacts(enhanced,'월세'))['관리비'],'월 25만원 (정액): 공용 15만원 · 전기 6만원 · 수도 4만원');
  assert.equal(Object.fromEntries(ownLegalFacts({...enhanced,floor_band:'고층',floor:undefined},'월세'))['층수'],'고층 / 총 8층');
  assert.deepEqual(ownLegalFacts(good,'월세'),legalFacts(good,'월세'));
});

test('own publication payload requires the new fields only in H1-fields mode',()=>{
 const data=new Map([...Object.entries(good).map(([k,v])=>[k,String(v)]),['location','서울 송파구 잠실동 40'],['parking','1.2'],['parking_basis','세대당'],['fee','25'],['fee_basis','정액 관리비'],['fee_item_공용','15'],['fee_item_전기','6'],['fee_item_수도','4'],['intake_channel','전화'],['authority','합성'],['requested_on','2025-01-01'],['advertising_terms','합성'],['office_verified','on']]);
 const context={listingId:'fixture',tier:'owner_listed',tx:'월세',ownFields:true};
 const payload=publicationPayload(data,context);
 assert.equal(payload.legal_display.parking_basis,'세대당');
 assert.deepEqual(payload.legal_display.fee_items,{공용:15,전기:6,수도:4});
 data.delete('parking_basis');
 assert.equal(publicationPayload(data,context),null);
 data.set('parking','1');
 assert.ok(publicationPayload(data,{...context,ownFields:false}));
});

test('admin publication validation explains invalid legal values beside their fields',()=>{
 const base=new Map([...Object.entries(good).map(([k,v])=>[k,String(v)]),['location','서울 송파구 잠실동 40'],['parking','1'],['parking_basis','세대당'],['fee','12'],['fee_basis','정액 관리비'],['intake_channel','전화'],['authority','합성'],['requested_on','2025-01-01'],['advertising_terms','합성'],['office_verified','on']]);
 const context={tier:'owner_listed',tx:'월세',ownFields:true};
 const cases=[
  [[['floor','9'],['total_floors','8']],'floor',/총층수/],
  [[['location','서울 송파구 잠실동']],'location',/지번/],
  [[['fee_item_공용','13']],'fee',/합계/],
  [[], 'fee_unitemized',/확인할 수 없음/],
  [[['fee_item_공용','5'],['fee_unitemized','on']],'fee_unitemized',/지워/],
  [[['fee','0']],'fee',/관리비 없음/],
  [[['rooms','1.5']],'rooms',/정수/],
  [[['parking_basis','건축물대장상 총'],['parking','1.5']],'parking',/정수/],
  [[['direction_basis','가'.repeat(161)]],'direction_basis',/160자/]
 ];
 for(const [changes,name,reason] of cases){const data=new Map(base);for(const change of changes)data.set(...change);const errors=publicationFieldErrors(data,context);assert.match(errors[name],reason,name);assert.equal(publicationPayload(data,{listingId:'fixture',...context}),null,name);}
 const partial=new Map(base).set('fee_item_공용','5');
 assert.deepEqual(publicationFieldErrors(partial,context),{});
 assert.ok(publicationPayload(partial,{listingId:'fixture',...context}));
 const hidden=publicationPayload(new Map(partial).set('floor_band','중층').set('floor','3'),{listingId:'fixture',...context});
 assert.equal(hidden.verification_evidence.floor_actual,3);assert.equal('floor' in hidden.legal_display,false);
 assert.match(publicationFieldErrors(new Map(partial).set('floor_band','중층').set('floor',''),context).floor,/해당 층/);
});

test('fee basis normalization uses the shared legal values and omits incompatible items',()=>{
 const data=new Map([...Object.entries(good).map(([k,v])=>[k,String(v)]),['location','서울 송파구 잠실동 40'],['parking','1'],['parking_basis','세대당'],['fee','25'],['fee_basis','관리비 없음'],['fee_item_공용','25'],['intake_channel','전화'],['authority','합성'],['requested_on','2025-01-01'],['advertising_terms','합성'],['office_verified','on']]);
 const payload=publicationPayload(data,{listingId:'fixture',tier:'owner_listed',tx:'월세',ownFields:true});
 assert.equal(payload.legal_display.fee,0);
 assert.equal(Object.hasOwn(payload.legal_display,'fee_items'),false);
});

test('dong comes only from the legal 소재지 and is not limited to a few names', async () => {
  const { dongOf } = await import('../public/jamsilsari/js/legalListing.mjs');
  assert.equal(dongOf('서울 송파구 잠실동 40'), '잠실동');
  assert.equal(dongOf('송파구 송파동 1'), '송파동');
  assert.equal(dongOf('서울 송파구 신천동'), '신천동');
  assert.equal(dongOf('서울시 송파구 삼전동 59-2, 단일동'), '삼전동');
  for (const other of ['서울 강동구', '송파구', null, '']) assert.equal(dongOf(other), null);
});

test('the 동 filter matches the dong parsed from 소재지, not the district', async () => {
  const { selectListings } = await import('../public/jamsilsari/js/platformListings.mjs');
  const id = '20000000-0000-4000-8000-000000000001';
  const listing = { id, district: '송파구', closed_at: null };
  const verification = { listing_id: id, tier: 'owner_listed', verified_at: new Date().toISOString(), transaction_type: '월세', legal_display: { ...good, location: '서울 송파구 신천동 7' } };
  assert.equal(selectListings([listing], [verification])[0].dong, '신천동');
  assert.equal(selectListings([listing], [verification], { district: '신천동' }).length, 1);
  assert.equal(selectListings([listing], [verification], { district: '송파구' }).length, 0);
});
