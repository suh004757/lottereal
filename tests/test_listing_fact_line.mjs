import assert from 'node:assert/strict';
import test from 'node:test';
import {factLine} from '../public/jamsilsari/js/complexData.mjs';

const line = fee => factLine({transaction_type:'전세',legalDisplay:{area:40,floor:2,rooms:2,baths:1,fee,move_in:'즉시'}}).join(', ');
test('a home without a maintenance fee says so instead of showing zero won', () => {
  assert.match(line(0),/관리비 없음/);
  assert.match(line(5),/관리비 5만원/);
  assert.doesNotMatch(line(undefined),/관리비/);
});
