import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isCanonicalPhoneCode, normalizePhoneCode, platformState } from '../public/js/phoneAlert.mjs';
import { phoneLink } from '../public/js/adminPhoneAlerts.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('canonical Crockford codes are uppercase and exactly 12 characters', () => {
  assert.equal(normalizePhoneCode('ab12-cd34 ef56'), 'AB12CD34EF56');
  assert.equal(isCanonicalPhoneCode('AB12CD34EF56'), true);
  for (const ambiguous of ['I', 'L', 'O', 'U']) assert.equal(isCanonicalPhoneCode(`AB12CD34EF5${ambiguous}`), false);
  assert.equal(isCanonicalPhoneCode('AB12CD34EF5'), false);
});

test('platform states remain mutually exclusive', () => {
  assert.equal(platformState({ userAgent: 'KAKAOTALK iPhone', standalone: false }), 'external');
  assert.equal(platformState({ userAgent: 'iPhone Safari', standalone: false }), 'ios-install');
  assert.equal(platformState({ userAgent: 'iPhone Safari', standalone: true, permission: 'denied' }), 'denied');
  assert.equal(platformState({ userAgent: 'Macintosh Safari', touchPoints: 5 }), 'ios-install');
  assert.equal(platformState({ userAgent: 'Macintosh Safari', touchPoints: 0 }), 'ready');
  assert.equal(platformState({ userAgent: 'Chrome', permission: 'default' }), 'ready');
});

test('admin link keeps credentials in the fragment', () => {
  const token = 'a'.repeat(64);
  const link = phoneLink(token, 'AB12CD34EF56');
  assert.equal(link, `https://lottes.co.kr/admin/phone-alert.html#token=${token}&code=AB12CD34EF56`);
  assert.throws(() => phoneLink(token, 'AB12CD34EF5O'));
});

test('anonymous page has private CSP and no analytics', async () => {
  const html = await read('public/admin/phone-alert.html');
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.match(html, /worker-src 'self'/);
  assert.match(html, /manifest-src 'self'/);
  assert.doesNotMatch(html, /analytics|googletagmanager|privacyAnalytics/i);
  assert.ok(html.indexOf('phone-alert-entry.js') < html.indexOf('phone-alert.css'));
});

test('entry scrubs query and fragment before the module runs', async () => {
  const entry = await read('public/js/phone-alert-entry.js');
  assert.match(entry, /history\.replaceState\(null, '', location\.pathname\)/);
  assert.match(entry, /fragment\.get\('token'\)/);
  assert.match(entry, /fragment\.get\('code'\)/);
  assert.doesNotMatch(entry, /query\.get/);
});

test('service worker only handles push and click with fixed routes', async () => {
  const worker = await read('public/admin/phone-alert-sw.js');
  assert.match(worker, /addEventListener\('push'/);
  assert.match(worker, /addEventListener\('notificationclick'/);
  assert.doesNotMatch(worker, /addEventListener\(['"]fetch/);
  assert.doesNotMatch(worker, /\btag:/, 'a reused tag replaces the unread notification silently');
  assert.doesNotMatch(worker, /caches\.|cache\.add/);
  for (const target of ['/admin/dashboard.html#pf-requests', '/admin/dashboard.html', '/admin/dashboard.html#match-intros']) assert.ok(worker.includes(target));
});

test('manifest is scoped to the phone page and config holds only a public key', async () => {
  const manifest = JSON.parse(await read('public/admin/phone-alert.webmanifest'));
  assert.equal(manifest.start_url, '/admin/phone-alert.html');
  assert.equal(manifest.scope, '/admin/');
  const config = await read('public/js/alertConfig.mjs');
  assert.match(config, /VAPID_PUBLIC_KEY: '(B[A-Za-z0-9_-]{86})?'/);
  const script = await read('public/js/phoneAlert.mjs');
  assert.match(script, /if \(!config\.VAPID_PUBLIC_KEY\) return view\('unavailable'\)/);
  assert.match(script, /requestPermission\(\)/);
  assert.match(script, /addEventListener\('click', enable\)/);
});

test('RPC names and payload fields match the phone alert contract', async () => {
  const phone = await read('public/js/phoneAlert.mjs');
  for (const value of ['pf_phone_register', 'p_credential', 'p_endpoint', 'p_p256dh', 'p_auth', 'pf_phone_device', 'p_device_token', 'p_action']) assert.ok(phone.includes(value));
  const admin = await read('public/js/admin-alert-recipients.js');
  for (const value of ['pf_phone_admin_status', 'pf_phone_admin_link', 'pf_phone_admin_disable', 'p_label']) assert.ok(admin.includes(value));
});

test('required pending guidance and Korean copy are present', async () => {
  const html = await read('public/admin/phone-alert.html');
  for (const phrase of ['새 링크를 받아', '1~2분', '홈 화면에 추가', '시험 알림 보내기']) assert.ok(html.includes(phrase));
  assert.doesNotMatch(html, /·/);
});
