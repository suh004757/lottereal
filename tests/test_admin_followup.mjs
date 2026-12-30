import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {performanceData, sixMonthKeys} from '../public/js/adminPlatform.js';

const html = readFileSync(new URL('../public/admin/dashboard.html',import.meta.url),'utf8');
const dashboard = readFileSync(new URL('../public/js/admin-dashboard.js',import.meta.url),'utf8');
const today = readFileSync(new URL('../public/js/adminToday.mjs',import.meta.url),'utf8');

test('performance aggregates channels while preserving missing months and zero contracts', () => {
  const rows = [
    {month:'2026-12-01',channel:'zigbang',ad_spend_krw:300000,contracts:0},
    {month:'2026-12-01',channel:'other',ad_spend_krw:200000,contracts:0},
    {month:'2026-10-01',channel:'zigbang',ad_spend_krw:100000,contracts:2},
  ];
  const result = performanceData(rows,'2026-12');
  assert.deepEqual(sixMonthKeys('2026-12'),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
  assert.deepEqual(result.current,{month:'2026-12',spend:500000,contracts:0,costPerContract:null});
  assert.equal(result.months[0].spend,null);
  assert.equal(result.months[3].contracts,2);
});

test('performance calculates cost per contract only when contracts exist', () => {
  const result = performanceData([{month:'2026-12-01',channel:'zigbang',ad_spend_krw:500001,contracts:2}],'2026-12');
  assert.equal(result.current.costPerContract,250001);
});

test('dashboard removes report authoring and exposes the reduced report list', () => {
  const reports = html.match(/<section id="reports-section"[\s\S]*?<section id="pf-requests-section"/)?.[0] || '';
  assert.doesNotMatch(reports,/id="addReportBtn"|dashboard-report-title|dashboard-save-report-btn/);
  for (const label of ['제목','올린 날','상태','작업']) assert.match(reports,new RegExp(`<th>${label}</th>`));
  for (const removed of ['<th>#</th>','<th>글 주소</th>','<th>조회수</th>']) assert.ok(!reports.includes(removed));
  assert.match(dashboard,/글 보기/);
  // 초안으로만 바꾸면 공개 페이지는 남고 다음 글 내보내기가 멈춘다. 둘 다 처리하기 전에는 내리기를 두지 않는다.
  assert.doesNotMatch(dashboard,/withdrawReport|시장 글을 내렸습니다/);
});

test('today surface keeps the urgent categories in required order and separates suggestions', () => {
  const labels = ['새 문의','기한 있는 일','집 내놓기 요청','확인한 지 30일 지난 매물'];
  assert.doesNotMatch(today,/\['전화·방문 접수'/);
  const positions = labels.map(label => today.indexOf(`['${label}'`));
  assert.ok(positions.every(position => position >= 0));
  assert.deepEqual([...positions].sort((a,b) => a-b),positions);
  for (const label of ['집 내놓기 요청','신고나 통보로 멈춘 매물','다시 확인할 사무소']) assert.ok(today.includes(label),label);
  assert.match(html,/data-inquiry-board/);
  assert.match(dashboard,/onInquiryFilter\(status\)\s*\{\s*inquiryBoard\.activate\('',status\)/);
  assert.match(html,/급한 일이 없습니다/);
  assert.match(html,/해 보면 좋은 일/);
  assert.match(today,/잠실살이로 옮길 수 있는 매물/);
  assert.doesNotMatch(html,/data-stat-listings|data-stat-inquiries/);
});
