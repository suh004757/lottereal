import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

import {
  LISTING_VISIBILITIES,
  createdListingId,
  formatAdminListingPrice,
  listingVisibility,
  publicationEligibility,
  filterAdminListings,
  formatStoredManwon,
  priceFieldVisibility
} from '../public/js/adminListingPresentation.mjs';
import {resolveLotteRealListingChannelState, resolveLotteRealListingChannelStates} from '../public/js/services/listingSeparation.mjs';
import {linkListingRequest, listingPageWithTarget, requestDraft} from '../public/js/adminPlatform.js';

const id = '00000000-0000-4000-8000-000000000001';
const verification = {
  listing_id:id,tier:'owner_listed',verified_at:'2026-12-22T00:00:00Z',transaction_type:'매매',
  legal_display:{location:'잠실동 40',area:39,use:'공동주택',total_floors:8,floor:3,move_in:'즉시',rooms:2,baths:1,approved_on:'2011-01-01',parking:1,fee:0,fee_basis:'관리비 없음',direction:'남향',direction_basis:'거실',price:170000},tenant_method:null
};
function client(result) {
  return {from(){const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>result};return chain;}};
}

test('authoritative channel state distinguishes Jamsilsari, Lotte and unknown', async () => {
  assert.equal(await resolveLotteRealListingChannelState(client({data:verification,error:null}),id),'jamsilsari');
  assert.equal(await resolveLotteRealListingChannelState(client({data:null,error:null}),id),'lotte');
  assert.equal(await resolveLotteRealListingChannelState(client({data:null,error:{code:'42501'}}),id),'unknown');
});

test('all listing channel states come from one paged verification read', async () => {
  let reads = 0;
  const batchClient = {from(){
    const chain={select:()=>chain,order:()=>chain,limit:()=>chain,gt:()=>chain,then(resolve){reads += 1;resolve({data:[verification],error:null});}};
    return chain;
  }};
  const states = await resolveLotteRealListingChannelStates(batchClient,[{id},{id:'00000000-0000-4000-8000-000000000002'}]);
  assert.equal(reads,1);
  assert.deepEqual(states,['jamsilsari','lotte']);
});

test('closed_at always wins over channel state', () => {
  assert.equal(listingVisibility({closed_at:'2026-12-22'},'unknown'),'거래 완료');
  assert.equal(listingVisibility({},'jamsilsari'),'잠실살이');
  assert.equal(listingVisibility({},'lotte'),'롯데부동산');
  assert.equal(listingVisibility({},'unknown'),'불러오지 못함');
  assert.deepEqual(LISTING_VISIBILITIES,['롯데부동산','잠실살이','거래 완료','불러오지 못함']);
});

test('publication CTA uses the existing neighborhood boundary and never offers closed rows', () => {
  assert.deepEqual(publicationEligibility({address:'서울 송파구 잠실동 1',closed_at:null}),{eligible:true,reason:''});
  assert.equal(publicationEligibility({address:'서울 송파구 방이동 1'}).eligible,false);
  assert.match(publicationEligibility({address:'서울 송파구 방이동 1'}).reason,/잠실동·신천동·송파동/);
  for (const address of ['서울 송파구 올림픽로 99 (잠실동)','서울 송파구 잠실동40','서울 송파구 잠실동, 리센츠']) assert.equal(publicationEligibility({address}).eligible,true,address);
  assert.match(publicationEligibility({address:'서울 송파구 오금로 1 (방이동)'}).reason,/잠실동·신천동·송파동/);
  assert.equal(publicationEligibility({address:'서울 송파구 1'}).reason,'주소에 동 이름을 적어 주세요.');
  assert.match(publicationEligibility({address:'서울 송파구 잠실동 1',closed_at:'x'}).reason,/거래 완료/);
});

test('an exact selected listing is prepended even when it is outside the current twelve', () => {
  const page = Array.from({length:12},(_,index)=>({id:`page-${index}`}));
  const target = {id};
  assert.deepEqual(listingPageWithTarget(page,target,id),[target,...page]);
  assert.deepEqual(listingPageWithTarget([target,...page],target,id),[target,...page]);
});

test('request conversion transfers listing fields only and links with the dedicated RPC', async () => {
  const requestId = '00000000-0000-4000-8000-000000000010';
  const listingId = '00000000-0000-4000-8000-000000000011';
  assert.deepEqual(requestDraft({
    district:'잠실동',transaction_type:'매매',price_manwon:334000,
    owner_name:'신청인',owner_phone:'010-0000-0000'
  }), {title:'잠실동 매매',district:'잠실동',transactionType:'매매',price:334000,deposit:'',monthlyRent:''});
  const calls = [];
  await linkListingRequest(async (...args) => { calls.push(args); }, requestId, listingId);
  assert.deepEqual(calls, [['pf_admin_link_listing_request', {p_request_id:requestId,p_listing_id:listingId}]]);
});

test('created listing ids are accepted only from returned rows and never guessed', () => {
  assert.equal(createdListingId([{id}]),id);
  assert.equal(createdListingId({id}),id);
  assert.equal(createdListingId({success:true}),'');
  assert.equal(createdListingId([{id:'mock-123'}]),'');
});

test('search and visibility filters compose', () => {
  const rows=[{title:'잠실 전세',visibility:'롯데부동산'},{title:'신천 월세',visibility:'잠실살이'}];
  assert.deepEqual(filterAdminListings(rows,{query:'잠실',visibility:'롯데부동산'}),[rows[0]]);
});

test('30-day filter composes with search and visibility', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const rows=[
    {title:'잠실 전세',visibility:'롯데부동산',last_verified_at:'2026-11-01'},
    {title:'잠실 월세',visibility:'롯데부동산',last_verified_at:'2026-12-20'},
    {title:'신천 월세',visibility:'잠실살이',last_verified_at:null}
  ];
  assert.deepEqual(filterAdminListings(rows,{query:'잠실',visibility:'롯데부동산',ageDays:30,now}),[rows[0]]);
});

test('stored price unit is 만원 and transaction visibility preserves hidden values', () => {
  assert.equal(formatStoredManwon(35000),'3억 5,000만원');
  assert.deepEqual(priceFieldVisibility('매매'),{price:true,deposit:false,monthlyRent:false});
  assert.deepEqual(priceFieldVisibility('전세'),{price:true,deposit:false,monthlyRent:false});
  assert.deepEqual(priceFieldVisibility('월세'),{price:false,deposit:true,monthlyRent:true});
  assert.deepEqual(priceFieldVisibility('단기임대'),{price:true,deposit:true,monthlyRent:true});
});

test('admin list price reuses public display formatting including legacy monthly rent', () => {
  assert.equal(formatAdminListingPrice({property_type:'월세',price:1000,description:'월세 75만원'}),'보증금 1,000만원 / 월세 75만원');
  assert.equal(formatAdminListingPrice({property_type:'월세',price:75,deposit:1000,monthly_rent:75}),'보증금 1,000만원 / 월세 75만원');
});

test('dashboard keeps one exact-id editor and performs search and filtering from its cache', () => {
  const source=readFileSync(new URL('../public/js/admin-dashboard.js',import.meta.url),'utf8');
  assert.match(source,/매물은 저장됐고 지금은 롯데부동산에 보입니다\. 잠실살이에는 아직 올리지 못했습니다\./);
  assert.match(source,/자동으로 다시 저장하지 않습니다\. 목록을 확인해 주세요\./);
  assert.doesNotMatch(source,/await wait\(1000\)/);
  assert.match(source,/if \(!force && cachedAdminListings\) return cachedAdminListings/);
  assert.match(source,/generation === listingsLoadGeneration/);
  assert.match(source,/if \(generation !== listingsLoadGeneration\) return;/);
  assert.equal(publicationEligibility({location:{address:'서울 송파구 잠실동 40'}}).eligible,true);
  assert.match(source,/formatAdminListingPrice\(item\)/);
  assert.match(source,/openModal\(item, 'jamsilsari'\)/);
  assert.match(source,/admin_list_listing_verifications/);
  assert.match(source,/매물은 저장됐어요\. 접수 연결만 다시 시도해 주세요/);
  assert.match(source,/retry\.dataset\.retryRequestLink/);
  assert.match(source,/platformRequest = null;[\s\S]*setPlatformModalMode\(false\)/);
});
