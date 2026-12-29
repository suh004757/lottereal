import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {countSeekSource,seekSource} from '../public/jamsilsari/js/requestStatusIntegration.mjs';

const token = 'a'.repeat(64);
test('only known entrances are counted, and only after a saved request',async () => {
  const calls = [], client = {rpc:async (...args) => {calls.push(args);return {data:null,error:null};}};
  countSeekSource(client,token,'zigbang');
  countSeekSource(client,null,'zigbang');
  countSeekSource(client,token,'someone');
  countSeekSource(client,token,null);
  assert.deepEqual(calls,[['pf_count_seek_source',{p_token:token,p_source:'zigbang'}]]);
  assert.equal(seekSource('apt'),'apt');
  assert.equal(seekSource('<b>'),null);
  countSeekSource({rpc:async () => {throw new Error('offline');}},token,'villa');
  await new Promise(resolve => setImmediate(resolve));
});
test('every villa price page leads to its own neighbourhood',() => {
  for (const name of readdirSync('public/villas').filter(file => file.endsWith('.html'))) {
    const html = readFileSync(`public/villas/${name}`,'utf8');
    const dong = /<h1>([^ ]+동) 빌라/.exec(html)[1], place = encodeURIComponent(dong);
    assert.ok(html.includes(`seek.html?type=${encodeURIComponent('월세')}&amp;place=${place}&amp;from=villa"`),name);
    assert.ok(html.includes(`../jamsilsari/?district=${place}"`),name);
  }
});
