import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildSanitizedReportHtml, keepRangeTildes } from '../public/js/reportRenderSecurity.mjs';

const { Marked } = createRequire(import.meta.url)('../public/js/vendor/marked-18.0.11.min.js');

test('number ranges are never struck through', () => {
  const html = new Marked({ gfm: true }).parse(keepRangeTildes('4~6월 매달 4~7건, [표](https://a.kr/~b) ~~취소~~'));
  assert.match(html, /4~6월 매달 4~7건/);
  assert.match(html, /href="https:\/\/a\.kr\/~b"/);
  assert.match(html, /<del>취소<\/del>/);
  assert.equal(typeof buildSanitizedReportHtml, 'function');
});

test('no published article shows a struck-through range', () => {
  const folder = new URL('../public/reports/', import.meta.url);
  for (const file of readdirSync(folder).filter(name => name.endsWith('.html'))) {
    assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /<del>/, file);
  }
});

test('published articles never show our internal working language', () => {
  const folder = new URL('../public/reports/', import.meta.url);
  for (const file of readdirSync(folder).filter(name => name.endsWith('.html'))) {
    assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /운영 기준|예측 검색어|API 키|\bMCP\b/, file);
  }
});

test('table cells carry their column name for phone layouts', () => {
  const html = readFileSync(new URL('../public/reports/2026-12-31-jamsil-jugong-5-reconstruction-check.html', import.meta.url), 'utf8');
  const cells = html.match(/<td[^>]*>/g) || [];
  assert.ok(cells.length > 0 && cells.every(cell => cell.includes('data-label="') && !cell.includes('\\')));
});
