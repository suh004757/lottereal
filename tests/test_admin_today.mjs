import test from 'node:test';
import assert from 'node:assert/strict';
import {queueTasks, listingTasks, checkedCount, notOpenedYet, loadAllListingPages, mountAdminToday} from '../public/js/adminToday.mjs';

test('keeps moderation and reconfirmation distinct and uses the earliest notice', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const rows = [
    {status:'paused',notice_received_at:'2026-12-18T12:00:00Z'},
    {status:'paused',notice_received_at:'2026-12-16T10:00:00Z'},
    {status:'active',open_reports:1,last_confirmed_at:'2026-12-18T10:00:00Z'},
    {status:'active',last_confirmed_at:'2026-11-20T10:00:00Z'},
  ];
  assert.deepEqual(queueTasks(rows,now), {notices:2,remainingDays:0,moderation:3,reconfirm:1});
});

test('unknown counts cannot appear as empty results', () => {
  for (const value of [null, undefined, -1, '0', 1.5]) assert.throws(() => checkedCount(value));
  assert.equal(checkedCount(0), 0);
  assert.throws(() => queueTasks(null));
  assert.throws(() => queueTasks([{status:'paused',notice_received_at:'invalid'}]));
});

test('listing tasks count only stale and eligible Lotte listings', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const rows = [
    {address:'잠실동 1',closed_at:null,last_verified_at:'2026-11-01',visibility:'롯데부동산'},
    {address:'방이동 1',closed_at:null,last_verified_at:'2026-12-20',visibility:'롯데부동산'},
    {address:'신천동 1',closed_at:null,last_verified_at:'2026-12-20',visibility:'잠실살이'}
  ];
  assert.deepEqual(listingTasks(rows,now),{stale:1,lotteEligible:1});
  assert.throws(() => listingTasks(null,now));
});

test('loads every listing page so counts stay exact above 50', async () => {
  const rows = Array.from({length: 61}, (_, index) => ({id:index + 1}));
  const calls = [];
  const loaded = await loadAllListingPages(async ({page,pageSize}) => {
    calls.push(page);
    const from = (page - 1) * pageSize;
    return {ok:true,data:rows.slice(from,from + pageSize),meta:{total:rows.length}};
  }, 50);
  assert.equal(loaded.length,61);
  assert.deepEqual(calls,[1,2]);
});

test('zero requests hide the row, features not installed hide, and real failures stay visible', async t => {
  const node = tag => ({tag, children: [], hidden: false, listeners: {}, textContent: '',
    append(...items) { this.children.push(...items); }, setAttribute() {},
    addEventListener(name, run) { this.listeners[name] = run; }});
  const previous = globalThis.document;
  globalThis.document = {createElement: node};
  t.after(() => { globalThis.document = previous; });
  const {createAdminPlatformApi} = await import('../public/js/adminPlatform.js');
  const missing = {data: null, error: {code: 'PGRST202'}};
  const answers = {
    pf_admin_m1_ready: {data: true, error: null},
    admin_list_listing_requests: {data: null, count: 0, error: null},
    admin_count_new_intake_items: {data: null, error: {code: '42501'}},
    admin_list_offices: missing, admin_member_listing_queue: missing,
  };
  const root = node('ul');
  root.nextElementSibling = node('p');
  const api = createAdminPlatformApi({rpc: async name => answers[name]}, async () => {});
  const refresh = mountAdminToday(root, {api, stats: async () => 0});
  refresh();
  await new Promise(done => setTimeout(done, 20));
  const shown = root.children.filter(row => !row.hidden).map(row => [row.children[0].textContent, row.children[1].textContent]);
  assert.deepEqual(shown, [['전화·방문 접수', '불러오지 못함']]);
  assert.equal(root.nextElementSibling.hidden, true);
  answers.admin_count_new_intake_items = {data: 0, error: null};
  refresh();
  await new Promise(done => setTimeout(done, 20));
  assert.ok(root.children.every(row => row.hidden));
  assert.equal(root.nextElementSibling.hidden, false);
  assert.equal(notOpenedYet({code: '42501'}), false);
});

test('new inquiry action applies the unread filter before navigation', async t => {
  const node = tag => ({tag, children: [], hidden: false, listeners: {}, textContent: '',
    append(...items) { this.children.push(...items); }, setAttribute() {},
    addEventListener(name, run) { this.listeners[name] = run; }});
  const previous = globalThis.document;
  globalThis.document = {createElement: node};
  t.after(() => { globalThis.document = previous; });
  const root = node('ul');
  root.nextElementSibling = node('p');
  const filters = [];
  const api = {readiness: async () => true, rpc: async name => name === 'admin_member_listing_queue' ? [] : 0};
  const refresh = mountAdminToday(root,{api,stats:async () => 2,onInquiryFilter:value => filters.push(value)});
  refresh();
  await new Promise(done => setTimeout(done,20));
  root.children[0].children[2].listeners.click();
  assert.deepEqual(filters,['unread']);
});
