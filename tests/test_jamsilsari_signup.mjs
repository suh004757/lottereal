import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONSENT_VERSION,ENABLE_EMAIL_SIGN_IN} from '../public/jamsilsari/js/config.mjs';
import {rememberConsent,takeConsent} from '../public/jamsilsari/js/platformAuth.mjs';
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
  assert.ok(read('docs/platform/apply-040-member-signup.sql').includes(`check (consent_version in ('${CONSENT_VERSION}'))`));
});
test('no name is collected and email sign-in stays closed',() => {
  assert.equal(ENABLE_EMAIL_SIGN_IN,false);
  for (const file of ['accountPage','contractPage']) assert.doesNotMatch(read(`public/jamsilsari/js/${file}.mjs`),/display_name/);
});
test('consent links lead to published pages that stay out of search',() => {
  assert.match(read('public/jamsilsari/terms.html'),/noindex,nofollow/);
  assert.match(read('public/privacy.html'),/id="jamsilsari"/);
});
