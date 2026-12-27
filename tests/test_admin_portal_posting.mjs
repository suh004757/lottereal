import test from 'node:test';
import assert from 'node:assert/strict';
import {hiddenLineCount, portalCopyFields, PORTALS, validPortalUrl} from '../public/js/adminPortalPosting.mjs';
import {loadPortalPhotos, photoZip} from '../public/js/adminPortalPhotos.mjs';

const listing = { title:'채광이 좋은 집', description:'채광이 좋습니다.\n101동 403호\n받은사무실\n내부 메모\n테스트이름\n010-0000-0000', property_type:'월세', price:80, deposit:0,
  contact_name:'테스트이름', owner_phone:'010-0000-0000', internal_memo:'비공개', address:'가상주소' };

test('advertising copy projects only stored fields and suppresses private lines', () => {
  const values = Object.fromEntries(portalCopyFields(listing, {floor:-1,rooms:0,area:33,move_in:'즉시',fee:0}, {source_office:'받은사무실'}));
  assert.equal(values.제목,'채광이 좋은 집');
  assert.equal(values.설명,'채광이 좋습니다.');
  assert.equal(hiddenLineCount(listing,{source_office:'받은사무실'}),5);
  assert.equal(values.보증금,'0만원');
  assert.equal(values.월세,'80만원');
  assert.equal(values['해당 층'],'-1층');
  assert.equal(values['방 수'],'0개');
  assert.equal(values.관리비,'0만원');
  assert.equal(values.총층수,'');
  assert.equal(values.전용면적,'33㎡');
  assert.ok(!JSON.stringify(values).includes('비공개'));
});

test('empty or unrecognized fields are not invented', () => {
  const values = Object.fromEntries(portalCopyFields({property_type:'unknown',title:'101동',description:'４０３호'}));
  for (const key of ['제목','설명','거래 종류','금액','전용면적','입주 가능일','관리비']) assert.equal(values[key],'',key);
});

test('references accept verified HTTPS portal hosts only', () => {
  for (const [key,{site}] of Object.entries(PORTALS)) assert.equal(validPortalUrl(key,site),true);
  assert.equal(validPortalUrl('zigbang','https://www.zigbang.com/room/50'),true);
  assert.equal(validPortalUrl('dabang','https://www.dabangapp.com/room/50'),true);
  assert.equal(validPortalUrl('naver','https://new.land.naver.com/complexes/50?articleNo=50'),true);
  for (const suffix of ['.example.test','@example.test',':443','/x\\test','/x\ny','#x']) assert.equal(validPortalUrl('zigbang',`https://ceo.zigbang.com${suffix}`),false,suffix);
  assert.equal(validPortalUrl('zigbang',PORTALS.dabang.site),false);
  assert.equal(validPortalUrl('naver','http://landad.naver.com/x'),false);
  assert.equal(validPortalUrl('naver',''),true);
});

test('photo download creates independent blobs and a valid ZIP directory', async () => {
  const urls = ['/first','/second'];
  const files = await loadPortalPhotos(urls,async (url,options) => {
    assert.ok(urls.includes(url)); assert.equal(options.credentials,'omit');
    return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/png'}});
  });
  assert.deepEqual(files.map(f => f.name),['photo-1.png','photo-2.png']);
  const zip = new DataView(await photoZip(await Promise.all(files.map(async f => ({name:f.name,bytes:new Uint8Array(await f.blob.arrayBuffer())})))).arrayBuffer());
  assert.equal(zip.getUint32(0,true),0x04034b50);
  assert.equal(zip.getUint32(14,true),0x55bc801d);
  assert.equal(zip.getUint32(zip.byteLength-22,true),0x06054b50);
  assert.equal(zip.getUint16(zip.byteLength-12,true),2);
  await assert.rejects(loadPortalPhotos(['/not-image'],async () => new Response('<h1>not an image</h1>')));
});
