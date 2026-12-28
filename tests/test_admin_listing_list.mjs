import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applicablePriceFields, filterListingTab, listingCopyDraft, listingFacts, listingPhoto,
  listingPriceIssue, listingSearchText, listingTabCounts, verificationAgeDays,
} from '../public/js/adminListingList.mjs';
import {filterAdminListings} from '../public/js/adminListingPresentation.mjs';

const now = Date.parse('2026-12-28T00:00:00Z');
const rows = [
  {id:'fresh',title:'잠실엘스',last_verified_at:'2026-12-20T00:00:00Z'},
  {id:'due',title:'삼전동 투룸',last_verified_at:'2026-11-01T00:00:00Z'},
  {id:'never',title:'미확인'},
  {id:'closed',closed_at:'2026-12-10T00:00:00Z'},
  {id:'deleted',admin_deleted_at:'2026-12-11T00:00:00Z'},
];

test('list tabs are exclusive and counts match visible states', () => {
  assert.deepEqual(listingTabCounts(rows,now),{public:1,due:2,closed:1,deleted:1});
  assert.deepEqual(filterListingTab(rows,'due',now).map(row => row.id),['due','never']);
  assert.equal(verificationAgeDays(rows[0],now),8);
});

test('search projection includes title, address, complex and district', () => {
  const text = listingSearchText({title:'전세',address:'서울 송파구',complex_name:'잠실엘스',district:'잠실동'});
  for (const needle of ['전세','송파구','잠실엘스','잠실동']) assert.ok(text.includes(needle));
  const row = {title:'전세',address:'서울 송파구',complex_name:'잠실엘스',district:'잠실동'};
  for (const query of ['송파구','잠실엘스','잠실동']) assert.deepEqual(filterAdminListings([row],{query}),[row]);
});

test('photo, facts and missing or zero price warnings are explicit', () => {
  assert.deepEqual(listingPhoto({images:[]}),{src:'',count:0,label:'사진 없음'});
  assert.equal(listingPhoto({images:['a.jpg','b.jpg']}).label,'사진 2장');
  assert.equal(listingFacts({area:84,floor:15}),'전용 84㎡, 15층');
  assert.equal(listingPriceIssue({property_type:'전세',price:0}),'가격이 0원입니다');
  assert.equal(listingPriceIssue({property_type:'월세',deposit:0,monthly_rent:95}),'');
  assert.equal(listingPriceIssue({property_type:'월세',deposit:3000,monthly_rent:null}),'가격 확인 필요');
});

test('quick price exposes only amounts applicable to the transaction', () => {
  assert.deepEqual(applicablePriceFields({property_type:'전세',price:120000}).map(field => field.name),['price']);
  assert.deepEqual(applicablePriceFields({property_type:'월세',deposit:3000,monthly_rent:95}).map(field => field.name),['deposit','monthlyRent']);
});

test('copy draft excludes photos, checks, intake and checked dates', () => {
  const draft = listingCopyDraft({title:'잠실 전세',images:['private.jpg'],price:120000,last_verified_at:'2026-12-20',
    tier:'owner_listed',intake_channel:'전화',verification_evidence:{authority:'확인'},address:'서울 송파구 잠실동',floor:15});
  assert.equal(draft.title,'잠실 전세 복사본');
  assert.equal(draft.price,120000);
  assert.equal(draft.floor,15);
  for (const key of ['images','last_verified_at','tier','intake_channel','verification_evidence']) assert.equal(Object.hasOwn(draft,key),false,key);
});
