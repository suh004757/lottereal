import assert from 'node:assert/strict';
import test from 'node:test';

import {
  listingVisibility,
  publicationEligibility,
  filterAdminListings,
  formatStoredManwon,
  priceFieldVisibility
} from '../public/js/adminListingPresentation.mjs';
import {resolveLotteRealListingChannelState} from '../public/js/services/listingSeparation.mjs';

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

test('closed_at always wins over channel state', () => {
  assert.equal(listingVisibility({closed_at:'2026-12-22'},'unknown'),'거래 완료');
  assert.equal(listingVisibility({},'jamsilsari'),'잠실살이');
  assert.equal(listingVisibility({},'lotte'),'롯데부동산');
  assert.equal(listingVisibility({},'unknown'),'확인 못 함');
});

test('publication CTA uses the existing neighborhood boundary and never offers closed rows', () => {
  assert.deepEqual(publicationEligibility({address:'서울 송파구 잠실동 1',closed_at:null}),{eligible:true,reason:''});
  assert.equal(publicationEligibility({address:'서울 송파구 방이동 1'}).eligible,false);
  assert.match(publicationEligibility({address:'서울 송파구 방이동 1'}).reason,/잠실동·신천동·송파동/);
  assert.match(publicationEligibility({address:'서울 송파구 잠실동 1',closed_at:'x'}).reason,/거래 완료/);
});

test('search and visibility filters compose', () => {
  const rows=[{title:'잠실 전세',visibility:'롯데부동산'},{title:'신천 월세',visibility:'잠실살이'}];
  assert.deepEqual(filterAdminListings(rows,{query:'잠실',visibility:'롯데부동산'}),[rows[0]]);
});

test('stored price unit is 만원 and transaction visibility preserves hidden values', () => {
  assert.equal(formatStoredManwon(35000),'3억 5,000만원');
  assert.deepEqual(priceFieldVisibility('매매'),{price:true,deposit:false,monthlyRent:false});
  assert.deepEqual(priceFieldVisibility('전세'),{price:true,deposit:true,monthlyRent:false});
  assert.deepEqual(priceFieldVisibility('월세'),{price:false,deposit:true,monthlyRent:true});
});
