import test from 'node:test';
import assert from 'node:assert/strict';
import {groupPastAds,pastAdMonths} from '../public/jamsilsari/js/pastAds.mjs';

const ad = (dong,deal_type,advertised_month) => ({dong,deal_type,advertised_month});

test('hundreds of ads in one dong become one line per month', () => {
  const rows = Array.from({length:240},(_,i) => ad('삼전동',i % 3 ? '월세' : '전세',`2026-${String(i % 12 + 1).padStart(2,'0')}-01`));
  const [group] = groupPastAds([ad('잠실동','매매','2026-12-01'),...rows]);
  assert.equal(group.dong,'삼전동');
  assert.equal(group.ads.length,240);
  const months = pastAdMonths(group.ads);
  assert.equal(months.length,12);
  assert.equal(months[0].month,'2026-12-01');
});

test('a month shows only the deal types it had', () => {
  assert.deepEqual(pastAdMonths([ad('삼전동','월세','2026-12-01'),ad('삼전동','전세','2026-12-01'),ad('삼전동','월세','2026-12-01')]),
    [{month:'2026-12-01',counts:'월세 2, 전세 1'}]);
});
