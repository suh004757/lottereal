import {test} from 'node:test';
import assert from 'node:assert/strict';
import {coarseMapQueries,enableMap} from '../public/jamsilsari/js/platformMap.mjs';

const flush = () => new Promise(resolve => setTimeout(resolve,0));

function fixture({fail = false} = {}) {
  const nodes = {};
  const node = id => nodes[id] = {
    id, hidden: id === 'map', textContent: '', children: [], listeners: {}, attributes: {},
    addEventListener(name,handler) { this.listeners[name] = handler; },
    setAttribute(name,value) { this.attributes[name] = String(value); },
    replaceChildren(...children) { this.children = children; this.textContent = ''; },
    append(...children) { this.children.push(...children); },
  };
  const button = node('map-button');
  button.hidden = true;
  const region = node('map');
  const mapsCreated = [], overlays = [];
  const maps = {
    load: callback => callback(),
    services: {
      Status: {OK:'OK'},
      Geocoder: class { addressSearch(query,callback) { callback([{x:'127.08',y:'37.51'}],'OK'); } },
    },
    LatLng: class { constructor(y,x) { this.y=y; this.x=x; } },
    LatLngBounds: class { extend() {} },
    Circle: class { constructor(o) { overlays.push(['circle',o]); } },
    CustomOverlay: class { constructor(o) { overlays.push(['label',o]); } },
    Map: class { constructor(target,options) { mapsCreated.push({target,options}); } setBounds() {} },
    Marker: class {},
  };
  const priorDocument = globalThis.document;
  const priorWindow = globalThis.window;
  globalThis.window = {kakao:{maps}};
  globalThis.document = {
    querySelector: selector => nodes[selector.slice(1)] || null,
    createElement: tag => ({tag,setAttribute(name,value) { this[name]=String(value); }}),
    head: {append(script) { queueMicrotask(() => fail ? script.onerror(new Error('blocked')) : script.onload()); }},
  };
  return {
    button,region,mapsCreated,overlays,
    restore() { globalThis.document=priorDocument; globalThis.window=priorWindow; },
  };
}

test('map queries expose only coarse dong names', () => {
  const rows = [
    {city:'서울특별시',district:'송파구',dong:'잠실동',address:'올림픽로 99 101동 1203호'},
    {city:'서울특별시',district:'송파구',dong:'잠실동',address:'다른 상세 주소'},
    {city:'서울특별시',district:'신천동'},
  ];
  assert.deepEqual(coarseMapQueries(rows),['서울특별시 잠실동','서울특별시 신천동']);
  assert.equal(coarseMapQueries(rows).join(' ').includes('101동'),false);
  assert.deepEqual(coarseMapQueries([{dong:'101동 1203호',address:'비공개'}]),[]);
});

for (const [surface,rows] of [
  ['list',() => [{city:'서울특별시',dong:'잠실동'},{city:'서울특별시',dong:'신천동'}]],
  ['detail',() => [{city:'서울특별시',dong:'송파동',address:'비공개 상세 주소'}]],
]) {
  test(`${surface} map renders with a simulated Kakao SDK`, async t => {
    const view = fixture();
    t.after(() => view.restore());
    enableMap(rows,'0123456789abcdef0123456789abcdef');
    assert.equal(view.button.hidden,false);
    await view.button.listeners.click();
    await flush();
    assert.equal(view.region.hidden,false);
    assert.equal(view.button.attributes['aria-expanded'],'true');
    assert.equal(view.mapsCreated.length,1);
    assert.deepEqual(view.overlays.slice(0,2).map(([kind]) => kind),['circle','label']);
    assert.doesNotMatch(view.region.textContent,/열 수 없습니다/);
  });

  test(`${surface} keeps its UI usable when the Kakao SDK fails`, async t => {
    const view = fixture({fail:true});
    t.after(() => view.restore());
    enableMap(rows,'0123456789abcdef0123456789abcdef');
    await view.button.listeners.click();
    await flush();
    assert.equal(view.region.textContent,'지도를 열 수 없습니다. 지도 없이도 매물 정보는 계속 볼 수 있습니다.');
    assert.equal(view.region.hidden,false);
    assert.equal(view.button.hidden,false);
  });
}