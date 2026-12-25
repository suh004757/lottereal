import test from 'node:test';
import assert from 'node:assert/strict';
import {browseRows} from '../public/jamsilsari/js/browsePage.mjs';

 test('member failure preserves own inventory, primary failure is not hidden', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const all = async () => ({listings:[{id}],verifications:[{listing_id:id,tier:'site_visit',verified_at:new Date().toISOString()}]});
  const fail = async () => {throw new Error('unavailable');};
  assert.deepEqual((await browseRows({all,allMembers:fail})).active.map(r=>r.id),[id]);
  await assert.rejects(browseRows({all:fail,allMembers:fail}),/unavailable/);
});
