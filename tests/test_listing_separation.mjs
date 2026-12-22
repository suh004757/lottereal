import assert from 'node:assert/strict';
import test from 'node:test';

import {
  jamsilsariDetailUrl,
  resolveLotteRealListingChannel,
  separateLotteRealListings,
  shouldShowJamsilsariLink
} from '../public/js/services/listingSeparation.mjs';

const ids = Object.freeze({
  samgong: '00000000-0000-0000-0000-000000000001',
  yongsan: '00000000-0000-0000-0000-000000000002',
  shortStay: '00000000-0000-0000-0000-000000000003',
  home: '00000000-0000-0000-0000-000000000004'
});

function legalDisplay(overrides = {}) {
  return {
    location: '잠실동 40', area: 39, use: '공동주택', total_floors: 8, floor: 3,
    move_in: '즉시', rooms: 2, baths: 1, approved_on: '2011-01-01', parking: 1,
    fee: 0, fee_basis: '관리비 없음', direction: '남향', direction_basis: '거실',
    price: 170000, ...overrides
  };
}

function verification(listingId, overrides = {}) {
  return {
    listing_id: listingId,
    tier: 'owner_listed',
    verified_at: '2026-12-22T00:00:00Z',
    transaction_type: '매매',
    legal_display: legalDisplay(),
    tenant_method: null,
    ...overrides
  };
}

function syntheticClient(result) {
  return {
    from(table) {
      assert.equal(table, 'pf_public_listing_verifications_h1');
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        gt: () => chain,
        eq: () => chain,
        maybeSingle: async () => result,
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
      };
      return chain;
    }
  };
}

const existingListings = [
  { id: ids.samgong, title: '삼공빌딩' },
  { id: ids.yongsan, title: '용산 사옥' },
  { id: ids.shortStay, title: '방이동 단기임대' }
];

test('published Jamsilsari homes are removed while the three live Lotte listings remain', async () => {
  const client = syntheticClient({ data: [verification(ids.home)], error: null });
  const result = await separateLotteRealListings(client, [...existingListings, { id: ids.home, title: '잠실 집' }]);
  assert.deepEqual(result.listings, existingListings);
  assert.equal(result.jamsilsariPublicCount, 1);
  assert.equal(result.lookupSucceeded, true);
});

test('withdrawn homes return to Lotte and unpublished new homes stay there', async () => {
  const rows = [
    verification(ids.home, { tier: 'withdrawn' }),
    verification(ids.yongsan, { legal_display: null })
  ];
  const listings = [{ id: ids.home }, { id: ids.yongsan }];
  const result = await separateLotteRealListings(syntheticClient({ data: rows, error: null }), listings);
  assert.deepEqual(result.listings, listings);
  assert.equal(result.jamsilsariPublicCount, 0);
});

test('Jamsilsari lookup failure is fail-open for lists and direct details', async () => {
  const client = syntheticClient({ data: null, error: { code: '42501', message: 'synthetic failure' } });
  const separated = await separateLotteRealListings(client, existingListings);
  assert.deepEqual(separated.listings, existingListings);
  assert.equal(separated.lookupSucceeded, false);
  assert.equal(await resolveLotteRealListingChannel(client, ids.home), 'lotte');
});

test('direct links use the stable listing id and route published homes to Jamsilsari', async () => {
  const client = syntheticClient({ data: verification(ids.home), error: null });
  assert.equal(await resolveLotteRealListingChannel(client, ids.home), 'jamsilsari');
  assert.equal(jamsilsariDetailUrl(ids.home), `jamsilsari/listing.html?id=${ids.home}`);
});

test('the Jamsilsari cross-link requires an explicit switch and at least three public homes', () => {
  assert.equal(shouldShowJamsilsariLink(false, 3), false);
  assert.equal(shouldShowJamsilsariLink(true, 2), false);
  assert.equal(shouldShowJamsilsariLink(true, 3), true);
  assert.equal(shouldShowJamsilsariLink(true, null), false);
});
