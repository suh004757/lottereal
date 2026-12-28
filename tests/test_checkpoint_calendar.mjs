import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as checkpoint from '../public/js/adminRequestCheckpoint.mjs';

test('date bound follows Seoul across day and month boundaries', () => {
  assert.deepEqual(checkpoint.checkpointDateBounds(new Date('2026-12-31T15:00:00Z')), {min:'2027-01-01',max:'2027-01-31'});
  assert.deepEqual(checkpoint.checkpointDateBounds(new Date('2028-02-29T14:59:59Z')), {min:'2028-02-29',max:'2028-03-30'});
});
