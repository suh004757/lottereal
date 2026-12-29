import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dateLabel,seoulDay,similarHomes,visitDays,visitSeekHref} from '../public/jamsilsari/js/visitModel.mjs';

test('Seoul midnight changes tomorrow and the 14th selectable day',() => {
  const before = new Date('2028-01-02T14:59:59.999Z'), at = new Date('2028-01-02T15:00:00.000Z');
  assert.equal(seoulDay(before),'2028-01-02');
  assert.equal(seoulDay(at),'2028-01-03');
  assert.deepEqual(visitDays(before),Array.from({length:14},(_,i)=>`2028-01-${String(i+3).padStart(2,'0')}`));
  assert.equal(visitDays(at)[0],'2028-01-04');
  assert.equal(visitDays(at).at(-1),'2028-01-17');
  assert.equal(dateLabel('2027-01-03'),'1월 3일 (일)');
});

test('Leap day and year rollover use civil dates',() => {
  assert.deepEqual(visitDays(new Date('2028-02-28T00:00Z')).slice(0,2),['2028-02-29','2028-03-01']);
  assert.equal(visitDays(new Date('2028-12-31T00:00Z'))[0],'2029-01-01');
});

test('Similar homes prioritize local ones and compare both monthly costs',() => {
  const target = {listing_id:'original',transaction_type:'월세',dong:'잠실동',amount:5000,monthly:80};
  const row = (id,deposit,monthly_rent,extra = {}) => ({id,deposit,monthly_rent,transaction_type:'월세',dong:'잠실동',status:{},...extra});
  const rows = [row('original',5000,80),row('near-rent-only',7000,80),row('near-both',4900,83),row('near-deposit-only',5000,160),
    row('other-dong',5000,80,{dong:'삼전동'}),row('closed',5000,80,{closed_at:'closed'}),row('wrong-type',5000,80,{transaction_type:'전세'}),row('hidden',5000,80,{status:null})];
  assert.deepEqual(similarHomes(target,rows).map(x => x.id),['near-both','near-deposit-only','near-rent-only']);
  const prefill = new URL(visitSeekHref(target),'https://example.test/');
  assert.deepEqual(Object.fromEntries(prefill.searchParams),{type:'월세',place:'잠실동',maxPrice:'5000',maxRent:'80'});
});
