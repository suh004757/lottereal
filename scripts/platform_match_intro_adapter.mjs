#!/usr/bin/env node
import {prepareSeekListings, matchPrice} from '../public/js/adminSeekMatch.mjs';
import {buildIntroCandidates} from '../public/js/adminMatchIntro.mjs';
import {SEEK_NEIGHBORHOODS} from '../public/jamsilsari/js/seekModel.mjs';

function fail() {
  process.exitCode = 1;
}

try {
  let source = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) source += chunk;
  const input = JSON.parse(source);
  const keys = ['seeks','listings','requests','states','complexes','now'];
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      keys.some(key => !(key in input)) ||
      ['seeks','listings','requests','states','complexes'].some(key => !Array.isArray(input[key])) ||
      !Number.isFinite(input.now)) throw new Error('invalid input');

  const listings = prepareSeekListings(input.listings, input.complexes);
  const result = buildIntroCandidates({
    seeks: input.seeks,
    listings,
    requests: input.requests,
    states: input.states,
    complexes: input.complexes,
  }, input.now);
  if (!result || !Array.isArray(result.pending)) throw new Error('invalid candidates');

  const allowedPlaces = new Set([...SEEK_NEIGHBORHOODS,...input.complexes.map(complex => complex.name)]);
  const output = result.pending.map(candidate => {
    const seekId = candidate?.seek?.id;
    const {source, targetId, priceKey, place, listing} = candidate ?? {};
    if ((typeof seekId !== 'string' && typeof seekId !== 'number') ||
        !['listing','request'].includes(source) ||
        (typeof targetId !== 'string' && typeof targetId !== 'number') ||
        (typeof priceKey !== 'string' && typeof priceKey !== 'number') ||
        !allowedPlaces.has(place) || !listing ||
        !['매매','전세','월세','단기임대'].includes(listing.type)) {
      throw new Error('unsafe candidate');
    }
    const price = matchPrice(listing);
    if (typeof price !== 'string' || !price) throw new Error('invalid price');
    return {
      seekId: String(seekId),
      source,
      targetId: String(targetId),
      priceKey: String(priceKey),
      transaction: listing.type,
      place,
      price,
    };
  });
  process.stdout.write(JSON.stringify(output));
} catch {
  fail();
}
