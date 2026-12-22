import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const html = readFileSync(new URL('../public/admin/dashboard.html', import.meta.url), 'utf8');
const platform = readFileSync(new URL('../public/js/adminPlatform.js', import.meta.url), 'utf8');

test('admin uses owner-approved names and removes exposed development terms', () => {
  for (const wanted of ['우리 매물','잠실살이에 올리기','손님 문의','시장 글','광고비와 계약','전화·방문 접수','함께하는 중개사무소','확인이 필요한 매물']) assert.ok(html.includes(wanted), wanted);
  for (const forbidden of ['>Listing<','>Inquiry<','Private timeline','슬러그','Markdown','메인 사이트의 매물 정보는 바뀌지 않습니다','기존 매물은 그대로 유지됩니다']) assert.ok(!`${html}\n${platform}`.includes(forbidden), forbidden);
});

test('publication action, confirmation and completion use the same words', () => {
  for (const wanted of ['잠실살이에 올리기','잠실살이에서 내리기','올릴 내용 확인하기','붙여넣은 글로 빈칸 채우기','저장됐는지 확인하지 못했습니다. 다시 누르기 전에 목록을 먼저 확인하세요.']) assert.ok(`${html}\n${platform}`.includes(wanted), wanted);
});
