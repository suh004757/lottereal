import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readCheckpoint} from '../public/jamsilsari/js/requestCheckpoint.mjs';

test('only a known result for the current request kind and a real date may be displayed', () => {
  assert.deepEqual(readCheckpoint('seek',{result:'no_match',next_on:'2028-02-29'}),
    {line:'조건에 맞는 매물을 아직 찾지 못했어요.',date:'2028-02-29'});
  assert.equal(readCheckpoint('seek',{result:'details_checked',next_on:'2028-02-29'}),null);
  assert.equal(readCheckpoint('owner',{result:'details_checked',next_on:'2027-02-29'}),null);
  assert.equal(readCheckpoint('owner',{result:'__proto__',next_on:'2028-02-29'}),null);
});
