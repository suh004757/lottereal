import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONSENT_VERSION,GOOGLE_CONSENT_VERSION,KAKAO_CONSENT_VERSION,ENABLE_EMAIL_SIGN_IN,ENABLE_KAKAO_SIGN_IN} from '../public/jamsilsari/js/config.mjs';
import {rememberConsent,takeConsent,startKakao,oauthIssue} from '../public/jamsilsari/js/platformAuth.mjs';
const read = path => readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const store = () => {const m = new Map();return {getItem:k => m.get(k) ?? null,setItem:(k,v) => m.set(k,v),removeItem:k => m.delete(k)};};
test('consent given before Google is used once, and only while fresh',() => {
  const s = store(), t = 1_000_000_000;
  assert.equal(takeConsent(s,t),false);
  rememberConsent(s,t);assert.equal(takeConsent(s,t + 60_000),true);assert.equal(takeConsent(s,t + 60_000),false);
  rememberConsent(s,t);assert.equal(takeConsent(s,t + 31 * 60_000),false);
  rememberConsent(s,t);assert.equal(takeConsent(s,t - 1),false);
  s.setItem('jamsilsari.consent','{"version":"old","at":1}');assert.equal(takeConsent(s,2),false);
  s.setItem('jamsilsari.consent','not json');assert.equal(takeConsent(s,2),false);
  assert.equal(takeConsent({getItem() {throw new Error();},removeItem() {throw new Error();}}),false);
});
test('consent version matches the database check',() => {
  assert.ok(read('docs/platform/apply-040-member-signup.sql').includes(`check (consent_version in ('${GOOGLE_CONSENT_VERSION}'))`));
  assert.ok(read('docs/platform/apply-046-kakao-signup.sql').includes(`check (consent_version in ('${GOOGLE_CONSENT_VERSION}', '${KAKAO_CONSENT_VERSION}'))`));
});
test('Kakao sign-in asks for the email only',() => {
  assert.equal(ENABLE_KAKAO_SIGN_IN,true);
  assert.equal(CONSENT_VERSION,KAKAO_CONSENT_VERSION);
  globalThis.location ??= new URL('https://local.invalid/jamsilsari/login.html');
  let call;
  startKakao({auth:{signInWithOAuth:value => {call = value;}}},'/jamsilsari/me.html');
  assert.equal(call.provider,'kakao');
  assert.deepEqual(call.options.queryParams,{scope:'account_email'});
  assert.equal(call.options.scopes,undefined);
});
test('Kakao cancellation and OAuth failure never display provider-supplied text',() => {
  const callback = 'https://local.invalid/jamsilsari/login.html';
  assert.equal(oauthIssue(new URL(`${callback}?error=access_denied`)),'cancelled');
  assert.equal(oauthIssue(new URL(`${callback}#error_code=provider_error`)),'failed');
  assert.equal(oauthIssue(new URL(`${callback}?code=placeholder`)),null);
});
test('no name is collected and email sign-in stays closed',() => {
  assert.equal(ENABLE_EMAIL_SIGN_IN,false);
  for (const file of ['accountPage','contractPage']) assert.doesNotMatch(read(`public/jamsilsari/js/${file}.mjs`),/display_name/);
});
test('consent links lead to published pages that stay out of search',() => {
  assert.match(read('public/jamsilsari/terms.html'),/noindex,nofollow/);
  assert.match(read('public/privacy.html'),/id="jamsilsari"/);
});
