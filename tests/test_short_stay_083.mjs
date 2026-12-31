import test from 'node:test';
import assert from 'node:assert/strict';
import {ownLegalFacts} from '../public/jamsilsari/js/legalListing.mjs';
import {isJamsilsariPublicVerification} from '../public/jamsilsari/js/publicVerification.mjs';
import {listingPrice,monthlyCosts,selectListings} from '../public/jamsilsari/js/platformListings.mjs';
import {filterRows,readFilters} from '../public/jamsilsari/js/browseFilters.mjs';
import {attachLeasedPeriods,closedPeriods,stayCost,stayMoveIn,shortStayMoveIn} from '../public/jamsilsari/js/shortStayDisplay.mjs';
import {listingShare} from '../public/jamsilsari/js/publicShare.mjs';
import {visitSeekHref,visitWeeklyPrice} from '../public/jamsilsari/js/visitModel.mjs';
import {rangeIsOpen,LEASE_TERMS,SHORTSTAY_LISTING_ID,quoteLease,weeksEnd} from '../public/js/utils/leaseQuote.mjs';

const type = '단기임대';
const snapshot = {location:'가상동 1',use:'다세대주택',area:42,floor:2,total_floors:4,move_in:'2026-11-08',rooms:2,baths:1,
  approved_on:'2005-01-02',parking:1,parking_basis:null,direction:'남향',direction_basis:'거실',
  weekly_rent:LEASE_TERMS.weeklyRent/10000,weekly_fee:LEASE_TERMS.weeklyMaintenance/10000,deposit:LEASE_TERMS.deposit/10000,
  cleaning_fee:LEASE_TERMS.cleaning/10000,minimum_weeks:LEASE_TERMS.minDays/7,weekly_fee_items:{'인터넷·TV':2,'공용부 청소':3,'건물 공용 관리':5}};
const v = {listing_id:SHORTSTAY_LISTING_ID,tier:'ad_unconfirmed',publication_stage:null,transaction_type:type,verified_at:'2026-12-30T00:00:00Z',legal_display:snapshot};
const [row] = selectListings([{id:SHORTSTAY_LISTING_ID,price:999,monthly_rent:999}], [v]);

test('short-stay facts are weekly, preserve unknown parking and reject mixed units', () => {
  const facts = Object.fromEntries(ownLegalFacts(snapshot,type));
  assert.equal(facts['거래예정가격'],'주 59만원');
  assert.equal(facts['반환 보증금'],'33만원');
  assert.equal(facts['퇴거 청소비'],'20만원 (계약당 1회)');
  assert.equal(facts['최소 계약 기간'],'1주');
  assert.match(facts['관리비'],/주 10만원.*인터넷·TV 2만원/);
  assert.match(facts['주차대수'],/기준 확인 필요/);
  assert.equal(shortStayMoveIn(snapshot.move_in,'2026-12-30'),'입주일 확인 필요');
  assert.equal(shortStayMoveIn(snapshot.move_in,snapshot.move_in),'2026-11-08부터 입주 가능');
  for (const bad of [{rent:59},{weekly_rent:0},{minimum_weeks:1.5},{weekly_fee_items:{'인터넷·TV':3}},{parking_basis:undefined},{location:'가상동 1 907호'}]) {
    assert.equal(ownLegalFacts({...snapshot,...bad},type),null);
  }
  assert.equal(isJamsilsariPublicVerification(v),true);
  assert.equal(isJamsilsariPublicVerification({...v,tier:'site_visit'}),false);
  assert.equal(isJamsilsariPublicVerification({...v,publication_stage:'ad_unconfirmed'}),false);
});

test('weekly rent is used in filters, sharing and visit, never monthly', () => {
  const monthly = {id:'monthly',transaction_type:'월세',legalDisplay:{deposit:900,rent:80}};
  assert.equal(listingPrice(row),'주 59만원');
  assert.equal(row.monthly_rent,null);
  assert.equal(monthlyCosts(row).monthly,null);
  assert.deepEqual(filterRows([row,monthly],{type:'월세',sort:'price'},[]),[monthly]);
  assert.deepEqual(filterRows([row,monthly],{sort:'price'},[]),[monthly,row]);
  assert.deepEqual(filterRows([row,monthly],{type,sort:'price',maxPrice:59},[]),[row]);
  assert.deepEqual(readFilters(new URLSearchParams({type,maxRent:60}),[]),{type});
  assert.equal(visitWeeklyPrice({amount:590000,monthly:null}),'주 59만원');
  assert.doesNotMatch(visitSeekHref({transaction_type:type,amount:590000,monthly:null}),/maxRent|maxPrice/);
  const share = listingShare({id:row.id,type,price:listingPrice(row)},'https://example.test/jamsilsari/listing.html');
  assert.match(JSON.stringify(share),/주 59만원/);
});

test('move-in follows leased dates and falls back when they cannot be read', async () => {
  const today = '2026-12-30', client = result => ({from:() => ({select:() => ({in:() => ({gte:async () => result})})})});
  const listing = {...row,property_type:type}, period = {listing_id:row.id,starts_on:'2027-01-01',ends_on:'2027-02-04'};
  const [leased] = await attachLeasedPeriods(client({data:[period]}),[listing],today);
  assert.equal(stayMoveIn(leased,today),'2027년 2월 5일부터 입주 가능');
  const [free] = await attachLeasedPeriods(client({data:[]}),[listing],today);
  assert.equal(stayMoveIn(free,today),'즉시입주');
  const [failed] = await attachLeasedPeriods(client({error:{}}),[listing],today);
  assert.equal(stayMoveIn(failed,today),'입주일 확인 필요');
});

test('days before a future move-in date cannot be picked', () => {
  const today = '2026-12-30', home = {legalDisplay:{move_in:'2027-01-20',minimum_weeks:1},leasedPeriods:[]};
  assert.equal(stayMoveIn(home,today),'2027년 1월 20일부터 입주 가능');
  assert.equal(rangeIsOpen(closedPeriods(home,today),'2027-01-19','2027-01-25'),false);
  assert.equal(rangeIsOpen(closedPeriods(home,today),'2027-01-20','2027-01-26'),true);
});

test('any weekly home is priced from its own terms, and the application page agrees', () => {
  assert.deepEqual(stayCost({weekly_rent:40,weekly_fee:5,cleaning_fee:10},3),{lease:135,cleaning:10,total:145});
  for (const weeks of [1,2,3,4,8]) {
    const page = quoteLease('2030-01-01',weeksEnd('2030-01-01',weeks));
    const ad = stayCost({weekly_rent:LEASE_TERMS.weeklyRent / 10000,weekly_fee:LEASE_TERMS.weeklyMaintenance / 10000,cleaning_fee:LEASE_TERMS.cleaning / 10000},weeks);
    assert.equal(ad.lease * 10000,page.total);
  }
});

test('a listing from any 동 can be picked in the filter', () => {
  assert.deepEqual(readFilters(new URLSearchParams({district:'성수동'}),[]),{});
  assert.deepEqual(readFilters(new URLSearchParams({district:'성수동'}),[],['잠실동','성수동']),{district:'성수동'});
});
