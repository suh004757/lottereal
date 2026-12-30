import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {listPublicListingsFromSupabase} from '../public/js/services/publicListingRepository.mjs';

test('old listing URL exposes the same destination with or without JS', async () => {
  const html = await readFile(new URL('../public/listings.html',import.meta.url),'utf8');
  assert.equal(html.match(/content="0; url=([^"]+)"/)?.[1], 'jamsilsari/#listings');
  assert.match(html,/data-listings-redirect href="jamsilsari\/#listings"/);
});

test('commas, brackets and quotes stay inside the quoted search value', async () => {
  let filter;
  const request = {then:resolve => resolve({data:[],error:null})};
  for (const name of ['select','eq','order','range','ilike','gte','lte','neq','in','is']) request[name] = () => request;
  request.or = value => {filter = value;return request;};
  await listPublicListingsFromSupabase({from:() => request},'*',{query:'잠실, (빌라) "a\\'});
  assert.ok(filter.startsWith('title.ilike."%잠실, (빌라) \\"a\\\\%",description.ilike."'),filter);
});
