import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const dashboard = readFileSync(new URL('../public/admin/dashboard.html', import.meta.url), 'utf8');
const boot = readFileSync(new URL('../public/js/admin-dashboard.js', import.meta.url), 'utf8');
const help = readFileSync(new URL('../public/js/adminHelp.mjs', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/css/admin-help.css', import.meta.url), 'utf8');

test('dashboard boots the isolated help surface and styles it separately', () => {
  assert.match(dashboard, /admin-help\.css/);
  assert.match(boot, /mountAdminHelp/);
  assert.match(boot, /firstVisit: true/);
  assert.match(help, /lr-admin-guide-seen-v2/);
  assert.match(css, /@media \(max-width: 767px\)/);
});

test('guide stays within four named steps and help uses real action labels', () => {
  for (const label of ['오늘 할 일', '매물 올리기', '문의한 손님', '거래 완료']) {
    assert.ok(help.includes(label), label);
    assert.ok(dashboard.includes(label), `dashboard action missing: ${label}`);
  }
  assert.doesNotMatch(help, /자동 발행.*켜져|곧 사용할 수/);
  assert.match(help, /아직 사용할 수 없습니다/);
});

test('storage access is guarded and dialog supports escape and focus restoration', () => {
  assert.match(help, /try\s*\{[\s\S]*storage\.getItem/);
  assert.match(help, /try\s*\{[\s\S]*storage\.setItem/);
  assert.match(help, /event\.key === 'Escape'/);
  assert.match(help, /target\?\.focus/);
  assert.match(help, /처음 안내 다시 보기/);
});
