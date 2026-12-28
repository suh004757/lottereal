import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOfficeInvite, readAndClearInvite, claimOfficeInvite, DECLARATION_VERSION} from '../public/jamsilsari/js/officeInvite.mjs';
const token = 'a'.repeat(48);
const office = '00000000-0000-4000-8000-000000000001';
test('only the issued lowercase hex fragment is valid', () => {
  assert.equal(parseOfficeInvite(`#${token}`), token);
  for (const bad of ['', token, `#${token.toUpperCase()}`, `#${token}&x=1`, '#token=' + token, '#%61' + token.slice(1), `#${token}\n`]) {
    assert.equal(parseOfficeInvite(bad), null);
  }
});
test('cleans fragment and query before returning the token', () => {
  const history = {replaceState(...args) { assert.deepEqual(args, [null, '', '/jamsilsari/office-invite.html']); }};
  assert.equal(readAndClearInvite({hash: `#${token}`, search: '?unexpected=1'}, history), token);
  assert.throws(() => readAndClearInvite({hash: `#${token}`}, {replaceState() { throw Error('failed'); }}));
});
test('no RPC without a verified session or a valid invite', async () => {
  const forbidden = () => assert.fail('unexpected RPC');
  assert.equal(await claimOfficeInvite(forbidden, token, false), 'login');
  assert.equal(await claimOfficeInvite(forbidden, 'invalid', true, true), 'invalid');
  assert.equal(await claimOfficeInvite(forbidden, token, true), 'undeclared');
});
test('uses only the approved RPC with the token in JSON body', async () => {
  assert.equal(await claimOfficeInvite(async (method, body) => {
    assert.equal(method, 'claim_office_invite');
    assert.deepEqual(body, {token,declaration:DECLARATION_VERSION});
    return {data:office,error:null};
  }, token, true, true), 'accepted');
});
test('unusable invites and operational failures stay distinct', async () => {
  const check = (response) => claimOfficeInvite(async () => response,token,true,true);
  assert.equal(await check({error:{code:'22023'}}), 'invalid');
  assert.equal(await check({error:{code:'PGRST202'}}), 'unavailable');
  assert.equal(await check({error:{code:'42501'}}), 'unavailable');
  assert.equal(await check({data:null}), 'unknown');
  assert.equal(await claimOfficeInvite(async () => {throw Error('network');},token,true,true), 'unknown');
});
