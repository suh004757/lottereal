import assert from 'node:assert/strict';
import test from 'node:test';

import {officialEvidenceForFact} from '../public/jamsilsari/js/officialListingEvidence.mjs';
import {JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION} from '../public/jamsilsari/js/publicVerification.mjs';

const official = checked_on => ({source:'국토교통부 건축물대장',checked_on});

test('detail evidence is field-specific and accepts only the server projection shape', () => {
  const evidence = {use:official('2026-12-28'),approved_on:official('2026-12-27'),parking:official('2026-12-26')};
  assert.deepEqual(officialEvidenceForFact('용도',evidence,{}),{
    field:'use',source:'국토교통부 건축물대장',checkedOn:'2026-12-28',
  });
  assert.equal(officialEvidenceForFact('전용면적',evidence,{}),null,'unit-derived fields are never badged');
  assert.equal(officialEvidenceForFact('층수',evidence,{}),null,'a combined floor line must not imply unit evidence');
  assert.equal(officialEvidenceForFact('주차대수',evidence,{parking_basis:'세대당'}),null);
  assert.equal(officialEvidenceForFact('주차대수',evidence,{parking_basis:'건축물대장상 총'})?.checkedOn,'2026-12-26');
});

test('browser-shaped claims and malformed dates fail closed', () => {
  for (const item of [
    {source:'직원 확인',checked_on:'2026-12-28'},
    {source:'국토교통부 건축물대장',checked_on:'2026-12-28',unit:'301호'},
    official('2026-02-30'),
  ]) assert.equal(officialEvidenceForFact('용도',{use:item},{}),null);
});

test('public verification asks only for safe evidence and never a unit identifier', () => {
  const fields = JAMSILSARI_PUBLIC_VERIFICATION_PROJECTION.split(',');
  assert.ok(fields.includes('official_field_evidence'));
  assert.equal(fields.includes('verification_evidence'),false);
  assert.equal(fields.some(field => /unit|호수/i.test(field)),false);
});