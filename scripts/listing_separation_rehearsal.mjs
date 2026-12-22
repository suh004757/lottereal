#!/usr/bin/env node
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {separateLotteRealListings} from '../public/js/services/listingSeparation.mjs';

function parseEnv(text) {
  return Object.fromEntries(text.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*([A-Z0-9_]+)=(.*)\s*$/.exec(line);
    return match ? [[match[1], match[2].replace(/^['"]|['"]$/g, '')]] : [];
  }));
}

function localEndpoint(raw, host) {
  const url = new URL(raw);
  assert.ok(['host.docker.internal', 'localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.port, '44321');
  assert.ok(['host.docker.internal', 'localhost', '127.0.0.1'].includes(host));
  url.hostname = host;
  return url;
}

function restClient(base, key) {
  const request = (table) => {
    const params = new URLSearchParams();
    let maybeSingle = false;
    const chain = {
      select(fields) { params.set('select', fields); return chain; },
      order(field) { params.set('order', `${field}.asc`); return chain; },
      limit(value) { params.set('limit', String(value)); return chain; },
      gt(field, value) { params.set(field, `gt.${value}`); return chain; },
      eq(field, value) { params.set(field, `eq.${value}`); return chain; },
      maybeSingle() { maybeSingle = true; return execute(); },
      then(resolve, reject) { return execute().then(resolve, reject); }
    };
    async function execute() {
      const response = await fetch(new URL(`/rest/v1/${table}?${params}`, base), {
        headers: {
          apikey: key,
          authorization: `Bearer ${key}`,
          accept: maybeSingle ? 'application/vnd.pgrst.object+json' : 'application/json'
        },
        signal: AbortSignal.timeout(6000)
      });
      if (response.status === 406 && maybeSingle) return {data: null, error: null};
      if (!response.ok) return {data: null, error: {code: String(response.status)}};
      return {data: await response.json(), error: null};
    }
    return chain;
  };
  return {from: request};
}

export async function rehearse(envFile, host = 'host.docker.internal') {
  const env = parseEnv(await readFile(envFile, 'utf8'));
  const base = localEndpoint(env.JSL_SUPABASE_URL, host);
  const key = env.JSL_ANON_KEY;
  assert.ok(key && key.length > 20, 'local anon credential missing');
  const client = restClient(base, key);
  const response = await client.from('property_listings').select('id,title').order('id').limit(1000);
  assert.equal(response.error, null, 'synthetic property listing read failed');
  const all = response.data || [];
  const separated = await separateLotteRealListings(client, all);
  assert.equal(separated.lookupSucceeded, true, 'Jamsilsari public lookup failed closed instead of exercising separation');
  const hidden = new Set(all.map((row) => row.id).filter((id) => !separated.listings.some((row) => row.id === id)));
  assert.equal(separated.listings.some((row) => hidden.has(row.id)), false);
  assert.ok(all.length >= separated.jamsilsariPublicCount, 'synthetic counts are inconsistent');
  const required = ['삼공', '용산', '단기'];
  const observedKnownLive = required.filter((marker) => all.some((row) => String(row.title || '').includes(marker)));
  for (const marker of observedKnownLive) {
    assert.ok(separated.listings.some((row) => String(row.title || '').includes(marker)), `known Lotte listing was removed: ${marker}`);
  }
  return {
    total: all.length,
    lotte: separated.listings.length,
    jamsilsari: separated.jamsilsariPublicCount,
    observedKnownLive: observedKnownLive.length,
    fixtureLiveListings: required.length
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [envFile, host = 'host.docker.internal'] = process.argv.slice(2);
  if (!envFile) throw new Error('usage: listing_separation_rehearsal.mjs ENV_FILE [HOST]');
  const result = await rehearse(envFile, host);
  console.log(`synthetic_db total=${result.total} lotte=${result.lotte} jamsilsari=${result.jamsilsari} known_live_observed=${result.observedKnownLive} fixture_live=${result.fixtureLiveListings}`);
}
