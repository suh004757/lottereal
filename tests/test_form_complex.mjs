import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {formComplex} from '../public/jamsilsari/js/formComplex.mjs';

const fetchFixture = async url => new Response(readFileSync(url));
test('price-page handoff accepts only one listed slug, including outlying neighborhoods',async () => {
  assert.deepEqual(await formComplex(new URLSearchParams('complex=geoyeo-1'),fetchFixture),{slug:'geoyeo-1',name:'거여1단지',dong:'거여동'});
  for (const query of ['','complex=unknown','complex=__proto__','complex=geoyeo-1&complex=park-rio','complex=거여1단지']) {
    assert.equal(await formComplex(new URLSearchParams(query),fetchFixture),null);
  }
  assert.equal(await formComplex(new URLSearchParams('complex=geoyeo-1'),async () => new Response('',{status:404})),null);
});
