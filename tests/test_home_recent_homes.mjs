import test from 'node:test';
import assert from 'node:assert/strict';
import {latestHomeLinks} from '../public/js/homeRecentHomes.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const office = (n,extra = {}) => ({listing_id:id(n),verified_at:`2026-12-0${n}T00:00:00Z`,tier:'owner_listed',transaction_type:'전세',legal_display:{location:'가상예시동 9999-9999 501호',area:44},...extra});

test('home shows at most three recent public records and no unit or street address',() => {
  const links = latestHomeLinks([office(1),office(2),office(4),office(8,{tier:'withdrawn'}),office(9,{tier:'ad_unconfirmed'})],[{
    id:id(3),last_confirmed_at:'2026-12-03T00:00:00Z',transaction_type:'매매',legal_display:{location:'가상예시동 9999-9999 301호',area:49},
  }]);
  assert.deepEqual(links.map(link => link.href),[4,3,2].map(n => `jamsilsari/listing.html?id=${id(n)}${n === 3 ? '&source=member' : ''}`));
  assert.deepEqual(links.map(link => link.summary),['전세 44㎡','매매 49㎡','전세 44㎡']);
  assert.match(links[0].label,/가상예시동 전세 전용 44㎡/);
  assert.ok(links.every(link => !/9999|호/.test(link.summary)));
  assert.ok(links.every(link => !link.href.includes(id(9))));
  assert.deepEqual(latestHomeLinks([],[]),[]);
});
