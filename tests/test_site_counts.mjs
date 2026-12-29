import {test} from 'node:test';
import assert from 'node:assert/strict';
import {APP_CONFIG} from '../public/js/config/appConfig.js';
import {mountSiteCounts,sourceOf} from '../public/js/siteCounts.mjs';

const origin = 'https://fixture.invalid';
const platform = `${origin}/jamsilsari/`;
const id = '00000000-0000-4000-8000-000000000080';
const adminKey = `sb-${new URL(APP_CONFIG.SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
const storage = values => Object.assign({...values},{getItem(k) {return this[k] ?? null;},setItem(k,v) {this[k] = v;}});
function run(path, {choice = 'allowed',referrer = '',admin = false,dnt = '0',rpcFailure = false} = {}) {
  const requests = [], clicks = [];
  const win = {location:{href:origin+path},navigator:{doNotTrack:dnt},addEventListener(){},setTimeout:fn => fn(),
    localStorage:storage({lr_analytics_choice:choice}),sessionStorage:storage({})};
  if (admin) Object.defineProperty(win.localStorage,adminKey,{enumerable:true,get(){assert.fail('session value read');}});
  mountSiteCounts(win,{referrer,addEventListener(_,fn){clicks.push(fn);}},(name,payload) => {
    requests.push([name,payload]);
    return rpcFailure ? Promise.reject(Error('synthetic unavailable')) : Promise.resolve();
  });
  return {win,requests,click(selector){clicks.forEach(fn => fn({target:{closest(s){return s === selector;}}}));}};
}
const payload = (event,source,listing = null) => ['pf_count_event',{p_event:event,p_listing:listing,p_source:source}];

test('classifies allowed sources without retaining URL text',() => {
  const url = new URL(platform);
  for (const [ref,expected] of [['','direct'],['https://www.google.co.kr/?q=fixture','google'],['https://search.naver.com','naver'],
    ['https://www.zigbang.com','zigbang'],['https://map.kakao.com','kakao'],[`${origin}/villas/test.html?private=1`,'price'],
    [`${origin}/home.html`,'site'],['https://naver.com.fixture.invalid','other'],['malformed','other']]) assert.equal(sourceOf(url,ref),expected);
  assert.equal(sourceOf(new URL(`${platform}seek.html?from=apt&text=fixture`),'https://google.com'),'price');
  assert.equal(sourceOf(url,`${platform}listing.html`,'naver'),'naver');
  assert.equal(sourceOf(url,`${platform}listing.html`,'untrusted'),'site');
});

test('counts public pages until refused; checks current consent on each click',() => {
  for (const options of [{choice:'required-only'},{admin:true},{dnt:'1'},{dnt:'yes'}]) {
    const r = run('/jamsilsari/index.html',options);
    r.click('a[href^="tel:"]');
    assert.deepEqual(r.requests,[]);
  }
  for (const page of ['/admin/dashboard.html','/privacy.html','/privacy_EN.html','/EN.html#privacy','/jamsilsari/login.html','/jamsilsari/status.html']) {
    assert.deepEqual(run(page).requests,[]);
  }
  const r = run('/jamsilsari/request.html',{choice:null});
  assert.deepEqual(r.requests,[payload('visit','direct'),payload('owner_open','direct')]);
  r.win.localStorage.setItem('lr_analytics_choice','allowed');
  r.click('[data-notice-allow]');
  r.win.localStorage.setItem('lr_analytics_choice','required-only');
  r.click('a[href^="tel:"]');
  assert.deepEqual(r.requests,[payload('visit','direct'),payload('owner_open','direct')]);
});

test('sends only fixed values, dedupes clicks and swallows failed requests',() => {
  const r = run(`/jamsilsari/listing.html?id=${id}&query=not-sent`,{referrer:'https://search.naver.com/?q=not-sent',rpcFailure:true});
  r.click('a[href^="tel:"]');
  r.click('a[href^="tel:"]');
  assert.deepEqual(r.requests,[payload('visit','naver'),payload('listing','naver',id),payload('phone','naver',id)]);
  assert.deepEqual(run('/jamsilsari/listing.html?id=private').requests,[payload('visit','direct')]);
  assert.deepEqual(run('/jamsilsari/seek.html?from=villa').requests,[payload('visit','price'),payload('seek_open','price')]);
  for (const page of ['/villas/test.html','/apartments/test.html','/songpa-villa-prices.html','/songpa-apartment-prices.html']) {
    assert.deepEqual(run(page).requests,[payload('price','direct')]);
  }
});

test('public database functions never delete or update without a condition',async () => {
  // The hosted API refuses such statements; the disposable test database does not.
  const {readFileSync,readdirSync} = await import('node:fs');
  for (const name of readdirSync('docs/platform').filter(file => /^apply-(07[89]|0[89]\d|1\d\d)-.*\.sql$/.test(file))) {
    const sql = readFileSync(`docs/platform/${name}`,'utf8').replace(/--.*$/gm,'');
    for (const statement of sql.match(/\b(?:delete\s+from|update\s+public\.)[^;]*;/gi) ?? []) {
      assert.match(statement,/\bwhere\b/i,`${name}: ${statement}`);
    }
  }
});
