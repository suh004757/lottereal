import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pastAdKinds} from '../public/jamsilsari/js/pastAds.mjs';

const ad = (dong,deal_type,advertised_month) => ({dong,deal_type,advertised_month});

test('hundreds of similar ads become one kind with its latest month and no tally', () => {
  const rows = Array.from({length:240},(_,i) => ad('삼전동','월세',`2026-${String(i % 12 + 1).padStart(2,'0')}-01`));
  assert.deepEqual(pastAdKinds(rows),[{dong:'삼전동',deal_type:'월세',latest:'2026-12-01'}]);
});

test('the first kinds come from different dongs', () => {
  const rows = [ad('삼전동','월세','2026-12-01'),ad('삼전동','월세','2026-11-01'),ad('삼전동','전세','2026-12-01'),
    ad('방이동','매매','2026-10-01'),ad('잠실동','전세','2026-09-01')];
  assert.deepEqual(pastAdKinds(rows).map(({dong,deal_type}) => `${dong} ${deal_type}`),
    ['삼전동 월세','방이동 매매','잠실동 전세','삼전동 전세']);
});

test('the section says it is a sample of ended ads and never shows a tally', async () => {
  const html = await readFile(new URL('../public/jamsilsari/index.html',import.meta.url),'utf8');
  const section = html.match(/<section id="past-ads"[\s\S]*?<\/section>/)[0];
  assert.match(section,/과거 플랫폼에 올라왔던 매물 종류입니다/);
  assert.match(section,/일부예요/);
  assert.match(section,/지금 소개하는 매물은 아니에요/);
  assert.match(section,/집 사진은 공개하지 않아요/);
  assert.doesNotMatch(section,/\d+건|2년/);
});
