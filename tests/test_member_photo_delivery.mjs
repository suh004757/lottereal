import test from 'node:test';
import assert from 'node:assert/strict';

import {memberPhotoUrls} from '../public/jamsilsari/js/memberPhotoDelivery.mjs';
import {resolveMemberPhotoPath} from '../supabase/functions/member-photo/policy.mjs';

const listing = '11111111-1111-4111-8111-111111111111';
const office = '22222222-2222-4222-8222-222222222222';
const photo = '33333333-3333-4333-8333-333333333333';
const path = `member/${office}/${photo}.jpg`;

test('photo delivery stays strictly off unless explicitly enabled', () => {
  const row = {id: listing, photo_paths: [path]};
  assert.deepEqual(memberPhotoUrls(row, 'http://127.0.0.1:44321'), []);
  assert.deepEqual(memberPhotoUrls(row, 'http://127.0.0.1:44321', 'true'), []);
});

test('public photo URLs expose opaque ids instead of private storage paths', () => {
  const row = {id: listing, photo_paths: [path]};
  const urls = memberPhotoUrls(row, 'http://127.0.0.1:44321', true);
  assert.deepEqual(urls, [`http://127.0.0.1:44321/functions/v1/member-photo/${listing}/${photo}`]);
  assert.equal(urls[0].includes(office), false);
  assert.equal(urls[0].includes('jamsilsari-member-photos'), false);
});

test('malformed, cross-office, duplicate, and excessive manifests fail closed', () => {
  const base = {id: listing};
  for (const photo_paths of [
    null,
    [`member/${office}/not-a-uuid.jpg`],
    [`member/${office}/${photo}.png`],
    [path, path],
    Array.from({length: 9}, (_, i) => `member/${office}/33333333-3333-4333-8333-${String(i).padStart(12, '0')}.jpg`),
  ]) assert.deepEqual(memberPhotoUrls({...base, photo_paths}, 'http://127.0.0.1:44321', true), []);
});

test('edge policy resolves only an exact photo on the exact currently-public listing', () => {
  const rows = [{id: listing, photo_paths: [path]}];
  assert.equal(resolveMemberPhotoPath(listing, photo, rows), path);
  assert.equal(resolveMemberPhotoPath('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', photo, rows), null);
  assert.equal(resolveMemberPhotoPath(listing, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rows), null);
  assert.equal(resolveMemberPhotoPath(listing, photo, []), null);
  assert.equal(resolveMemberPhotoPath(listing, photo, [{id: listing, photo_paths: [path, path]}]), null);
});
