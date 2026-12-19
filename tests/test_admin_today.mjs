import test from 'node:test';
import assert from 'node:assert/strict';
import {queueTasks, checkedCount} from '../public/js/adminToday.mjs';

test('keeps moderation and reconfirmation distinct and uses the earliest notice', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  const rows = [
    {status:'paused',notice_received_at:'2026-12-18T12:00:00Z'},
    {status:'paused',notice_received_at:'2026-12-16T10:00:00Z'},
    {status:'active',open_reports:1,last_confirmed_at:'2026-12-18T10:00:00Z'},
    {status:'active',last_confirmed_at:'2026-11-20T10:00:00Z'},
  ];
  assert.deepEqual(queueTasks(rows,now), {notices:2,remainingHours:-2,moderation:3,reconfirm:1});
});

test('unknown counts cannot appear as empty results', () => {
  for (const value of [null, undefined, -1, '0', 1.5]) assert.throws(() => checkedCount(value));
  assert.equal(checkedCount(0), 0);
  assert.throws(() => queueTasks(null));
  assert.throws(() => queueTasks([{status:'paused',notice_received_at:'invalid'}]));
});
