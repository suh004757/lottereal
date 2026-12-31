import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickListings, showPriceListings} from '../public/js/priceListings.mjs';

const home = (id,dong,type,title = '빌라') => ({id,dong,transaction_type:type,title,legalDisplay:{location:`서울특별시 송파구 ${dong}`}});
const rows = [home('a','방이동','단기임대'),home('b','방이동','월세'),home('c','잠실동','매매','잠실엘스 전용 84'),home('d','잠실동','월세')];
const complexes = [{slug:'jamsil-els',name:'잠실엘스',officialName:'잠실엘스',dong:'잠실동'}];

test('homes are kept to the neighborhood, with weekly stays last', () => {
  assert.deepEqual(pickListings(rows,{place:'방이동'}).map(r => r.id),['b','a']);
  assert.deepEqual(pickListings(rows,{place:'삼전동'}),[]);
  assert.deepEqual(pickListings([...rows,home('e','석촌동','월세')]).map(r => r.id),['c','e','b','d','a']);
});
test('a complex page lists only homes in that complex', () => {
  assert.deepEqual(pickListings(rows,{place:'잠실동',complex:'jamsil-els',complexes}).map(r => r.id),['c']);
});
test('with no open homes the section stays hidden and untouched', async () => {
  const section = {dataset:{place:'삼전동'},hidden:true,querySelector() {throw new Error('should not be painted');}};
  await showPriceListings(section,{all:async () => ({listings:[],verifications:[]})});
  assert.equal(section.hidden,true);
});
