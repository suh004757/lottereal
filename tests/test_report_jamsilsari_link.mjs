import test from 'node:test';
import assert from 'node:assert/strict';
import {jamsilsariForReport, renderStaticReport, reportPlace} from '../scripts/export_static_reports.mjs';

const report = (title, extra = {}) => ({slug:'2026-12-28-sample',title,summary:'요약입니다.',report_md:'## 본문\n\n내용',
  evidence_json:[],created_at:'2026-12-28T00:00:00Z',updated_at:'2026-12-28T00:00:00Z',metadata:{},...extra});

test('article endings lead to the 잠실살이 page that fits the topic', () => {
  const first = title => jamsilsariForReport(report(title)).links[0][0];
  assert.equal(first('송파 전세 계약 확인할 점'), '../jamsilsari/seek.html');
  assert.equal(first('잠실 토지거래허가 연장'), '../jamsilsari/#towns');
  assert.match(jamsilsariForReport(report('송파 음식점 상가 임대차')).lead, /단지별 실거래가/);
});

test('every article has the ending once, except the 잠실살이 announcement', () => {
  const html = renderStaticReport(report('송파 전세 계약'));
  assert.equal(html.split('id="report-jamsilsari-title"').length, 2);
  assert.doesNotMatch(renderStaticReport(report('잠실살이를 열었어요', {slug:'2026-12-28-jamsilsari-open'})), /lr-report-jamsilsari/);
});

test('home articles offer the request form at the top, office articles keep the visit guide', () => {
  const top = title => renderStaticReport(report(title)).match(/lr-report-intent-actions">(.*?)<\/div>/s)[1];
  assert.match(top('송파 전세 계약 전 확인'), /jamsilsari\/seek\.html/);
  assert.match(top('잠실 사무실 관리비'), /contact\.html/);
  assert.doesNotMatch(top('잠실 사무실 관리비'), /seek\.html/);
  // Phones hide the top buttons and show the fixed bar instead.
  const bar = title => renderStaticReport(report(title)).match(/lr-mobile-actionbar"(.*?)<\/div>/s)[1];
  assert.match(bar('송파 전세 계약 전 확인'), /jamsilsari\/seek\.html/);
  assert.doesNotMatch(bar('잠실 사무실 관리비'), /seek\.html/);
});

test('an article about one 동 keeps its links in that 동', () => {
  assert.equal(reportPlace(report('삼전동 빌라 월세, 52%는 보증금 1억 원 이상')), '삼전동');
  assert.equal(reportPlace(report('송파·삼전동 부동산 상담 메모')), '');
  assert.equal(reportPlace(report('잠실주공5단지 76㎡ 시세')), '');
});
