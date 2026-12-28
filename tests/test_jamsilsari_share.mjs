import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {complexShare,kakaoCard,listingShare} from '../public/jamsilsari/js/publicShare.mjs';

const base = 'https://example.test/jamsilsari/listing.html?id=old&utm_source=ignored#ignored';

test('listing share uses only the public card fields and routing parameters',() => {
  const data = listingShare({id:'public-listing',complex:'public-complex',type:'전세',price:'1억',dong:'잠실동',area:84,
    images:['https://example.test/photo.png'],confirmed:'2026-01-01T15:00:00Z',title:'private',phone:'private',address:'private'},base);
  assert.deepEqual(Object.fromEntries(new URL(data.url).searchParams),{id:'public-listing',complex:'public-complex'});
  assert.equal(new URL(data.url).hash,'');
  assert.deepEqual(kakaoCard(data),{objectType:'feed',content:{title:'전세 1억',description:'잠실동 · 전용 84㎡ · 확인일 2026년 1월 2일',
    imageUrl:'https://example.test/photo.png',link:{webUrl:data.url,mobileWebUrl:data.url}}});
});

test('signed, private and untrusted photo links fall back to the common image',() => {
  for (const image of ['https://example.test/photo.png?token=private','https://example.test/storage/v1/object/sign/photo.png',
    'javascript:document.cookie','//example.test/photo.png','https://other.example.test/member.png']) {
    const data = listingShare({id:'public-listing',member:true,images:[image],dong:'잠실동 상세 주소',confirmed:'bad'},base);
    assert.equal(data.description,'');
    assert.equal(new URL(data.url).searchParams.get('source'),'member');
    assert.equal(kakaoCard(data).content.imageUrl,'https://example.test/jamsilsari/og-jamsilsari.png');
  }
});

test('complex shares clean URLs and public screens have static Open Graph metadata',() => {
  const data = complexShare({slug:'public-complex',name:'단지',dong:'잠실동'},base);
  assert.equal(data.url,'https://example.test/jamsilsari/complex.html?id=public-complex');
  assert.equal(kakaoCard(data).content.title,'단지 실거래가');
  for (const name of ['index','listing','complex','request']) {
    const html = readFileSync(new URL(`../public/jamsilsari/${name}.html`,import.meta.url),'utf8');
    for (const field of ['title','description','url','image']) assert.match(html,new RegExp(`<meta property="og:${field}" content="[^\"]+">`));
    assert.match(html,['index','request'].includes(name) ? /content="index,follow"/ : /content="noindex,follow"/);
  }
  const image = readFileSync(new URL('../public/jamsilsari/og-jamsilsari.png',import.meta.url));
  assert.equal(image.readUInt32BE(16),1200);
  assert.equal(image.readUInt32BE(20),630);
});
