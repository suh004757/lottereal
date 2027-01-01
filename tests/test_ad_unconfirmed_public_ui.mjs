import test from 'node:test';
import {importedAdFacts} from '../public/js/adminImportedAd.mjs';

test('import preview rejects surplus address text and requires a separate apartment building', () => {
  const row = {facts:{address:'가상동 산 9-1',use:'아파트',transaction_type:'월세'},checks:[],unit_note:'별채 A-071'};
  assert.ok(importedAdFacts(row).missing.includes('건물 동'));
  const ready = importedAdFacts(row,undefined,undefined,'101동');
  assert.equal(ready.payload.location,'가상동 산 9-1');
  assert.equal(ready.title,'가상동 아파트 월세');
  assert.equal(ready.payload.building_dong,'101동');
  assert.ok(!JSON.stringify(ready.payload).includes(row.unit_note));
  assert.ok(!Object.hasOwn(ready.payload,'field_provenance'));
  for (const suffix of [' 101동',' A-071',' 별채',' #3','\n']) {
    assert.ok(importedAdFacts({...row,facts:{...row.facts,address:row.facts.address+suffix}}).missing.includes('동과 지번'));
  }
});
import assert from 'node:assert/strict';

import {listingStatus,TIERS} from '../public/jamsilsari/js/listingStatus.mjs';
import {selectListings,isConfirmedListing} from '../public/jamsilsari/js/platformListings.mjs';
import {coarseMapGroups} from '../public/jamsilsari/js/platformMap.mjs';
import {fieldEvidenceBadge,separateVerifiedTotalFloors} from '../public/jamsilsari/js/officialListingEvidence.mjs';
import {listingShare} from '../public/jamsilsari/js/publicShare.mjs';
import {JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION} from '../public/jamsilsari/js/publicVerification.mjs';

const now = new Date('2026-12-29T03:00:00Z');
const id = '90000000-0000-4000-8000-000000000069';
const legal_display = {
  location:'서울특별시 송파구 잠실동 9999-9999 합성동',use:'다세대주택',price:95000,area:59.8,
  floor:4,total_floors:6,rooms:3,baths:1,direction:'남향',direction_basis:'거실 기준',
  move_in:'협의',approved_on:'2015-02-03',parking:5,parking_basis:'건축물대장상 총',fee:12,fee_basis:'정액 관리비',
};
const verification = {listing_id:id,tier:'ad_unconfirmed',verified_at:'2026-12-28T04:00:00Z',transaction_type:'매매',legal_display};
const listing = {id,title:'합성 재확인 매물',closed_at:null};

const make = (tag,text,attrs={}) => ({tag,text,attrs,children:[],append(...children){this.children.push(...children);}});

test('ad_unconfirmed is a fourth public stage without changing the existing three', () => {
  assert.deepEqual(Object.keys(TIERS),['site_visit','owner_listed','tenant_listed','ad_unconfirmed']);
  assert.deepEqual(TIERS.ad_unconfirmed,[
    '중개사 재확인 필요',
    '우리 사무소가 광고한 매물이에요. 시간이 지나면 가격이나 입주일이 바뀌거나 거래가 끝났을 수 있어서, 보러 가시기 전에 중개사가 한 번 더 확인해 드려요.',
  ]);
  const status = listingStatus(verification,{now});
  assert.equal(status.tierLabel,'광고 중');
  const stale = listingStatus(verification,{now:new Date(Date.parse(verification.verified_at) + 31 * 86400000)});
  assert.equal(stale.tierLabel,'중개사 재확인 필요');
  assert.equal(stale.needsReview,true);
  assert.equal(status.dateLabel,'올린 날');
  assert.equal(status.confirmed,false);
  assert.equal(status.needsReview,false);
  assert.doesNotMatch(`${status.dateLabel} ${status.label}`,/확인일|마지막 확인|확인됨/);
  for (const tier of ['site_visit','owner_listed','tenant_listed']) {
    const old = listingStatus({...verification,tier},{now});
    assert.equal(old.confirmed,true);
    assert.equal(old.dateLabel,'마지막 확인');
  }
});

test('an imported ad ages from the day it was advertised, not the day it was copied', () => {
  const pick = day => selectListings([{...listing,ad_registered_on:day}],[verification],{now})[0].status;
  const day = offset => new Date(+now - offset * 86400000).toISOString().slice(0,10);
  assert.equal(pick(day(5)).needsReview,false);
  assert.equal(pick(day(40)).tierLabel,'중개사 재확인 필요');
});

test('public projection carries only bounded imported provenance', () => {
  const fields = JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION.split(',');
  assert.ok(fields.includes('publication_stage'));
  assert.ok(fields.includes('imported_field_provenance'));
  assert.ok(fields.includes('official_field_evidence'));
  assert.equal(fields.some(field => /source_ref|external|staff|actor|unit|호수/i.test(field)),false);
});

test('ad_unconfirmed stays public but is excluded from confirmed-only selection and counts', () => {
  const [row] = selectListings([listing],[verification],{now});
  assert.equal(row.status.tier,'ad_unconfirmed');
  assert.equal(isConfirmedListing(row),false);
  assert.deepEqual(selectListings([listing],[verification],{now,confirmedOnly:true}),[]);
  assert.deepEqual(selectListings([listing],[verification],{now,tier:'site_visit'}),[]);
});

test('map aggregation exposes the stage without leaking an address', () => {
  const groups = coarseMapGroups([
    {...selectListings([listing],[verification],{now})[0],city:'서울특별시',address:'비공개 합성 상세주소'},
    {city:'서울특별시',dong:'잠실동',status:{tier:'owner_listed'},address:'또 다른 비공개 합성 주소'},
  ]);
  assert.deepEqual(groups,[{query:'서울특별시 잠실동',count:2}]);
  assert.doesNotMatch(JSON.stringify(groups),/9999|상세주소/);
});

test('detail field evidence says register basis or broker recheck beside supported fields', () => {
  const official = {use:{source:'국토교통부 건축물대장',checked_on:'2026-12-28'}};
  const status = listingStatus(verification,{now});
  const provenance = {
    use:{source:'외부 광고',observed_on:'2026-12-27'},approved_on:{source:'외부 광고',observed_on:'2026-12-27'},
    total_floors:{source:'외부 광고',observed_on:'2026-12-27'},
  };
  const register = fieldEvidenceBadge('용도',official,legal_display,status,make,provenance);
  const unresolved = fieldEvidenceBadge('사용승인일',official,legal_display,status,make,provenance);
  assert.equal(register.text,'건축물대장 기준');
  assert.equal(register.children[0].text,'2026.12.28 확인');
  assert.equal(unresolved.text,'중개사 재확인 필요');
  assert.match(unresolved.attrs.class,/needs-broker-review/);
  assert.equal(fieldEvidenceBadge('전용면적',official,legal_display,status,make,provenance),null);
  assert.deepEqual(separateVerifiedTotalFloors([['층수','4층 / 총 6층']],official,legal_display,status,provenance),[['해당 층','4층'],['총층수','6층']]);
});

test('share copy uses only 올린 날 for an unconfirmed ad date', () => {
  const share = listingShare({id,type:'매매',price:'9억 5,000만',dong:'잠실동',area:59.8,confirmed:verification.verified_at,dateLabel:'올린 날'},'https://example.test/jamsilsari/index.html');
  assert.match(share.description,/올린 날 2026년 12월 28일/);
  assert.doesNotMatch(share.description,/확인일|마지막 확인/);
});

test('an ad gone from the portal asks for a recheck at once and recovers when seen again', () => {
  const gone = listingStatus({...verification,publication_stage:'ad_missing'},{now});
  assert.deepEqual([gone.needsReview,gone.tierLabel,gone.explanation],[true,...TIERS.ad_unconfirmed]);
  assert.equal(listingStatus({...verification,publication_stage:'ad_unconfirmed'},{now}).tierLabel,'광고 중');
  assert.equal(listingStatus({...verification,tier:'owner_listed',publication_stage:'ad_missing'},{now}).needsReview,false);
});
