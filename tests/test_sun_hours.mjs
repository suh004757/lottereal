import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sunRow,sunText} from '../public/jamsilsari/js/sunHours.mjs';

const good = {direction:'동향',direction_basis:'거실 기준',winter:[1.4,1.6],spring:[0,6.3],summer:[4,4]};
test('hours are rounded to half an hour and keep their range',() => {
  assert.deepEqual([[1.4,1.6],[0,6.3],[0,.2],[4.8,5.2],[.9,1.8],[.6,.7],[0,.3]].map(sunText),
    ['약 1시간 30분','6시간 30분 이하','거의 안 들어요','약 5시간','약 1시간~2시간','약 30분','30분 이하']);
});
test('missing or impossible values show nothing',() => {
  assert.equal(sunRow(good),good);
  for (const bad of [null,{},{...good,direction:'<b>'},{...good,winter:[3,1]},{...good,summer:[1,99]},{...good,spring:null},{...good,direction_basis:'기준'}]) assert.equal(sunRow(bad),null);
});
test('the public answer carries results only, never the map values behind them',() => {
  const sql = readFileSync(new URL('../docs/platform/apply-076-listing-sun.sql',import.meta.url),'utf8');
  const answer = sql.slice(sql.indexOf('select jsonb_build_object'),sql.indexOf('from public.pf_listing_sun s'));
  assert.doesNotMatch(answer,/floor|distance|height|lat|lon/);
  assert.match(sql,/revoke all on public\.pf_listing_sun from public,anon,authenticated,service_role/);
});
