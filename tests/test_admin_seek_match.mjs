import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadAllSeekPages, matchDetails, matchPrice, matchSeekListing, newSeekMatchCount, prepareSeekListings} from '../public/js/adminSeekMatch.mjs';

const {complexes} = JSON.parse(readFileSync(new URL('../public/jamsilsari/data/complexes.json',import.meta.url)));
const seek = {status:'new',transaction_type:'전세',places:['잠실엘스'],budget_manwon:100000,rooms:'3개',move_in:'3개월 안',needs:['주차','반려동물']};
const row = {visibility:'롯데부동산',property_type:'전세',address:'서울특별시 송파구 올림픽로 99 (잠실동, 잠실엘스)',title:'채광 좋은 집',price:100000,currency:'KRW'};
const listings = (...rows) => prepareSeekListings(rows,complexes);
const match = (overrides, request = seek) => {const [listing] = listings({...row,...overrides}); return listing ? matchSeekListing(request,listing) : null;};

test('checks the exact cap and inclusive 10% boundary in stored 만원', () => {
  assert.equal(match({price:'100,000'}).near,false);
  assert.equal(match({price:100000.01}).near,true);
  assert.equal(match({price:110000}).near,true);
  assert.equal(match({price:110000.01}),null);
  assert.equal(match({price:1_000_000_000}),null);
  assert.equal(matchPrice(listings(row)[0]),'보증금 10억');
  assert.equal(match({property_type:'Jeonse',deposit:100000,price:undefined}).near,false);
  assert.equal(match({property_type:'For Sale'},{...seek,transaction_type:'매매'}).near,false);
  assert.equal(match({property_type:'Sale'}),null);
});

test('requires both monthly amounts; separates old and current stored shapes', () => {
  const monthly = {...seek,transaction_type:'월세',budget_manwon:2000,monthly_rent_manwon:100};
  const data = {property_type:'Monthly Rent',deposit:2000,monthly_rent:100,price:100};
  assert.equal(match(data,monthly).near,false);
  assert.equal(match({...data,monthly_rent:110},monthly).near,true);
  assert.equal(match({...data,deposit:2200,monthly_rent:110.01},monthly),null);
  assert.equal(match({...data,deposit:2200},monthly).near,true);
  assert.equal(match({...data,monthly_rent:0},monthly),null);
  assert.equal(match({...data,deposit:0},monthly),null);
  assert.equal(match({...data,deposit:null,monthly_rent:null,price:2000,description:'보증금 2000 월세 100만원'},monthly).near,false);
  assert.equal(match({...data,deposit:null,monthly_rent:null,price:100,metadata:{deposit:2000}},monthly).near,false);
  assert.equal(match({...data,deposit:null},monthly),null);
  assert.equal(match(data,{...monthly,monthly_rent_manwon:''}),null);
  const stay = {...monthly,transaction_type:'단기임대'};
  const weekly = match({property_type:'단기임대',price:25,deposit:100},stay);
  assert.equal(weekly.near,true);
  assert.ok(weekly.reasons.includes('월세로 얼마인지 확인 필요'));
  assert.equal(matchPrice(listings({...row,property_type:'단기임대',price:25,deposit:100})[0]),'보증금 100만원 / 등록 금액 25만원');
  assert.equal(match({property_type:'단기임대',price:25,deposit:3000},stay),null);
});

test('does not mix a named complex with other complexes or villas in its dong', () => {
  const dong = {...seek,places:['잠실동']};
  const ricenz = {address:'서울 송파구 올림픽로 135 (잠실동, 리센츠)'};
  assert.equal(match(ricenz),null);
  assert.equal(match(ricenz,dong).near,false);
  const villa = {address:'서울 송파구 잠실동 1-1',title:'잠실엘스 인근 빌라'};
  assert.equal(match(villa),null);
  assert.equal(match(villa,dong).near,false);
  assert.equal(match({address:'서울 송파구 올림픽로 99 101동'}).near,false);
  assert.equal(match({address:'서울 송파구 올림픽로 99-1'}),null);
  assert.equal(match({address:'서울 송파구 올림픽로 990'}),null);
  assert.equal(match({address:'서울특별시 송파구 올림픽로 99'},dong).near,false);
  assert.equal(match({address:'서울 송파구 신천동 (잠실엘스)'},dong),null);
  assert.equal(match({address:'서울 송파구 석촌동 1-1'},{...seek,places:['석촌동']}).near,false);
  assert.equal(match({address:'서울특별시 송파구 신천동, 장미2차'},{...seek,places:['잠실장미2차']}).near,false);
});

test('excludes empty amounts and inactive rows, without gating on optional facts', () => {
  for (const price of [null,undefined,0,'0',' ','1억원',true,-1]) assert.equal(match({price}),null);
  for (const inactive of [{closed_at:'date'},{admin_deleted_at:'date'},{visibility:'비공개'},{is_public:false},{visibility:undefined}]) assert.equal(match(inactive),null);
  assert.throws(() => match({visibility:'불러오지 못함'}),/visibility/);
  assert.equal(match({}, {...seek,status:'done'}),null);
  assert.equal(match({}, {...seek,budget_manwon:0}),null);
  assert.equal(match({}, {...seek,rooms:'4개 이상'}).near,false);
  assert.deepEqual(matchDetails(seek),['방 수 확인 필요','입주일 확인 필요','주차 확인 필요','반려동물 확인 필요']);
  assert.deepEqual(matchDetails(seek,{rooms:3,move_in:'즉시',parking:0}),['방 3개 맞음','즉시 입주 가능','등록된 주차 0대','반려동물 확인 필요']);
  assert.equal(matchDetails(seek,{rooms:2})[0],'방 2개 (희망 3개)');
});

test('reads every 049 page and counts distinct new customers with an exact hit only', async () => {
  const rows = Array.from({length:100},(_,i) => ({...seek,id:String(i),status:i === 65 ? 'contacted' : 'new',budget_manwon:i < 50 ? 90000 : 100000}));
  const offsets = [];
  const result = await loadAllSeekPages(args => {offsets.push(args.p_offset);return rows.slice(args.p_offset,args.p_offset+50);});
  assert.deepEqual(offsets,[0,50,100]);
  assert.equal(newSeekMatchCount(result,listings(row,row)),49);
  await assert.rejects(loadAllSeekPages(() => rows.slice(0,50)),/Overlapping/);
  await assert.rejects(loadAllSeekPages(() => null),/Unknown/);
});
