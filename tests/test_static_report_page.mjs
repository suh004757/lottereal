import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountReportCounts} from '../public/js/staticReportPage.mjs';

const slug = '2027-01-02-test';
function run({length=240,hidden=false,noHeading=false,automated=false,wrongPath=false,fail=false}={}) {
  let now=0, tick, choice;
  const requests=[], events={}, windowEvents={};
  const doc = {
    body:{dataset:{reportSlug:slug}}, visibilityState:hidden?'hidden':'visible',
    querySelector:() => ({querySelectorAll:() => noHeading ? [] : [{}]}),
    createRange:() => ({selectNodeContents(){},setEndBefore(){},toString:() => '가 '.repeat(length)}),
    addEventListener: (name, callback) => (events[name] ??= []).push(callback),
  };
  const win = {
    location:{href:`https://fixture.invalid/reports/${wrongPath?'other':slug}.html?q=private#private`},
    navigator:{webdriver:automated}, performance:{now:() => now}, localStorage:{getItem:() => choice},
    addEventListener: (name, callback) => windowEvents[name]=callback,
    setTimeout(fn,ms) { tick={fn,at:now+ms}; }, clearTimeout(){tick=null;},
    IntersectionObserver: class {
      constructor(cb) { this.cb=cb; }
      observe(){events.depth=this.cb;} unobserve(){} disconnect(){events.depth=null;}
    },
  };
  mountReportCounts(win,doc,(name,body) => {
    assert.equal(name,'pf_count_event');
    assert.deepEqual(body,{p_event:body.p_event,p_listing:slug,p_source:null});
    requests.push(body.p_event);
    return fail ? Promise.reject(Error('fixture failure')) : Promise.resolve();
  });
  return {requests,advance(ms) {now+=ms; if (tick && tick.at<=now) tick.fn();},
    visible(value) {doc.visibilityState=value?'visible':'hidden'; events.visibilitychange?.forEach(fn=>fn());},
    depth(ratio=1) {events.depth?.([{intersectionRatio:ratio}]);},
    restore() {windowEvents.pagehide(); windowEvents.pageshow();},
    refuse() {choice='required-only';},
    click(href) {events.click?.forEach(fn=>fn({target:{closest:s=>s==='a[href]'?{href}:null}}));},
  };
}

test('report read requires both depth and plausible visible time', () => {
  const r=run({hidden:true});
  r.depth(); r.advance(120_000);
  assert.deepEqual(r.requests,[]);
  r.visible(true);
  r.advance(19_000); r.depth(0);
  r.visible(false); r.advance(120_000); r.visible(true);
  assert.deepEqual(r.requests,['report_open']);
  r.depth(); r.advance(999);
  assert.deepEqual(r.requests,['report_open']);
  r.advance(1); r.restore(); r.advance(60_000);
  assert.deepEqual(r.requests,['report_open','report_read']);
});

test('short articles still require 15 seconds; time alone cannot finish a heading-less article', () => {
  const r=run({length:4});
  r.depth(); r.advance(14_999);
  assert.deepEqual(r.requests,['report_open']);
  r.advance(1);
  assert.deepEqual(r.requests,['report_open','report_read']);
  const empty=run({noHeading:true});
  empty.advance(60_000);
  assert.deepEqual(empty.requests,['report_open']);
});

test('only listing, seek and phone links count, once per page; failure is silent', () => {
  for (const href of ['../jamsilsari/?district=private#listings','../jamsilsari/seek.html?q=private','../jamsilsari/request.html','tel:000']) {
    const r=run({fail:true});
    for (const other of ['../jamsilsari/#towns','../jamsilsari/inquiry.html','https://other.invalid/jamsilsari/seek.html']) r.click(other);
    assert.deepEqual(r.requests,['report_open']);
    r.click(href); r.click(href);
    assert.deepEqual(r.requests,['report_open','report_action']);
  }
});

test('wrong paths, automation and a subsequent refusal do not send report events', () => {
  assert.deepEqual(run({wrongPath:true}).requests,[]);
  assert.deepEqual(run({automated:true}).requests,[]);
  const r=run({length:4});
  r.depth(); r.refuse(); r.advance(20_000); r.click('tel:000');
  assert.deepEqual(r.requests,['report_open']);
});
