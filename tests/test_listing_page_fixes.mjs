import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {listPublicListingsFromSupabase} from '../public/js/services/publicListingRepository.mjs';

test('every quick listing type exists in the select it fills', async () => {
  const html = await readFile(new URL('../public/listings.html',import.meta.url),'utf8');
  const options = [...html.matchAll(/<option value="([^"]*)"/g)].map(([,value]) => value);
  for (const [,type] of html.matchAll(/data-quick-type="([^"]*)"/g)) assert.ok(options.includes(type),type);
});

test('commas, brackets and quotes stay inside the quoted search value', async () => {
  let filter;
  const request = {then:resolve => resolve({data:[],error:null})};
  for (const name of ['select','eq','order','range','ilike','gte','lte','neq','in','is']) request[name] = () => request;
  request.or = value => {filter = value;return request;};
  await listPublicListingsFromSupabase({from:() => request},'*',{query:'잠실, (빌라) "a\\'});
  assert.ok(filter.startsWith('title.ilike."%잠실, (빌라) \\"a\\\\%",description.ilike."'),filter);
});
