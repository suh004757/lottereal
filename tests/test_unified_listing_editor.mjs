import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
  canonicalListingValues,
  channelEligibility,
  publicationPriceValues,
  runTwoPhaseListingSave,
  latestPublication,
  latestPublicationRecord,
  unlistReadbackStatus,
  canRetryPublication
} from '../public/js/unifiedListingEditor.mjs';

const id = '10000000-0000-4000-8000-000000000001';

test('canonical transaction values feed both storage contracts without drift', () => {
  const sale = canonicalListingValues({transactionType:'매매',price:'170000'});
  assert.deepEqual(publicationPriceValues(sale),{price:170000});
  const jeonse = canonicalListingValues({transactionType:'전세',price:'85000'});
  assert.deepEqual(publicationPriceValues(jeonse),{deposit:85000});
  const rent = canonicalListingValues({transactionType:'월세',deposit:'1000',monthlyRent:'80'});
  assert.deepEqual(publicationPriceValues(rent),{deposit:1000,rent:80});
});

test('Jamsilsari allows only three legal dongs and sale, jeonse or monthly rent with no unit number', () => {
  assert.deepEqual(channelEligibility('jamsilsari',{transactionType:'전세',address:'서울 송파구 잠실동 40, 101동'}),{eligible:true,reason:''});
  assert.match(channelEligibility('jamsilsari',{transactionType:'단기임대',address:'서울 송파구 잠실동 40'}).reason,/매매·전세·월세/);
  assert.match(channelEligibility('jamsilsari',{transactionType:'월세',address:'서울 송파구'}).reason,/동 이름/);
  assert.equal(channelEligibility('jamsilsari',{transactionType:'월세',address:'서울 송파구 삼전동 59-2'}).eligible,true);
  assert.match(channelEligibility('jamsilsari',{transactionType:'매매',address:'서울 송파구 잠실동 40, 101호'}).reason,/호수/);
  assert.deepEqual(channelEligibility('lotte',{transactionType:'단기임대',address:'서울 중구'}),{eligible:true,reason:''});
});

test('all validation happens before either write and duplicate submits share one operation', async () => {
  const calls=[];
  const operation=runTwoPhaseListingSave({
    validate:()=>({ok:false,message:'필수 확인'}),
    saveListing:async()=>calls.push('save'), publish:async()=>calls.push('publish'), readPublication:async()=>null
  });
  const [one,two]=await Promise.all([operation.submit(),operation.submit()]);
  assert.equal(one.status,'invalid');
  assert.equal(two.status,'invalid');
  assert.deepEqual(calls,[]);
});

test('publication uses the exact returned listing id and exposes retry only after confirmed non-application', async () => {
  const calls=[];
  const operation=runTwoPhaseListingSave({
    validate:()=>({ok:true,listing:{title:'합성'},publication:{tier:'owner_listed'}}),
    saveListing:async()=>({id}),
    publish:async(listingId)=>{calls.push(['publish',listingId]);throw new Error('lost');},
    readPublication:async(listingId)=>{calls.push(['read',listingId]);return null;}
  });
  const result=await operation.submit();
  assert.equal(result.status,'publication_failed');
  assert.equal(result.listingId,id);
  assert.equal(canRetryPublication(result),true);
  await operation.retryPublication();
  assert.deepEqual(calls,[['publish',id],['read',id],['publish',id],['read',id]]);

  const before={listing_id:id,tier:'owner_listed',verified_at:'2026-01-01'};
  const edit=runTwoPhaseListingSave({
    validate:()=>({ok:true,listing:{title:'수정'},publication:{tier:'owner_listed'},beforePublication:before}),
    saveListing:async()=>({id}),
    publish:async()=>{throw new Error('lost');},
    readPublication:async()=>[before]
  });
  assert.equal((await edit.submit()).status,'publication_failed');
});

test('ambiguous insert or publication readback never offers a retry', async () => {
  const noId=runTwoPhaseListingSave({
    validate:()=>({ok:true,listing:{},publication:{}}), saveListing:async()=>({success:true}),
    publish:async()=>assert.fail('must not publish'), readPublication:async()=>null
  });
  assert.equal((await noId.submit()).status,'listing_unknown');
  const unknown=runTwoPhaseListingSave({
    validate:()=>({ok:true,listing:{},publication:{}}), saveListing:async()=>({id}),
    publish:async()=>{throw new Error('lost');}, readPublication:async()=>{throw new Error('offline');}
  });
  const result=await unknown.submit();
  assert.equal(result.status,'publication_unknown');
  assert.equal(canRetryPublication(result),false);
  await assert.rejects(unknown.retryPublication(),/확인되지 않아/);
});

test('readback recognizes only an active latest record for the exact listing', () => {
  const withdrawn = {listing_id:id,tier:'withdrawn',verified_at:'2026-01-02'};
  const active = {listing_id:id,tier:'owner_listed',verified_at:'2026-01-01'};
  assert.equal(latestPublication([withdrawn,active],id),null);
  assert.equal(latestPublicationRecord([withdrawn],id),withdrawn);
  assert.equal(unlistReadbackStatus([withdrawn],id),'applied');
  assert.equal(unlistReadbackStatus([active],id),'not_applied');
  assert.equal(unlistReadbackStatus([{listing_id:id,tier:'future_tier',verified_at:'2026-01-03'}],id),'unknown');
  assert.equal(latestPublication([{listing_id:id,tier:'future_tier',verified_at:'2026-01-03'}],id),null);
  assert.equal(latestPublication([{listing_id:'other',tier:'owner_listed',verified_at:'2026-01-03'},{listing_id:id,tier:'site_visit',verified_at:'2026-01-02'}],id).tier,'site_visit');
});

test('dashboard exposes one full-width editor and retires the separate publication screen', () => {
  const html=readFileSync(new URL('../public/admin/dashboard.html',import.meta.url),'utf8');
  const nav=readFileSync(new URL('../public/js/adminNav.mjs',import.meta.url),'utf8');
  const dashboard=readFileSync(new URL('../public/js/admin-dashboard.js',import.meta.url),'utf8');
  const css=readFileSync(new URL('../public/css/admin-dashboard.css',import.meta.url),'utf8');
  assert.match(html,/id="unifiedListingEditor"/);
  assert.match(html,/id="unifiedListingForm"/);
  assert.match(html,/name="listingChannel"/);
  assert.match(html,/data-publication-history/);
  assert.match(dashboard,/renderPublicationHistory\(rows, editingPublication\)/);
  assert.match(dashboard,/editingHistoryLoaded/);
  assert.match(dashboard,/const openContext = propertyFormContext\.capture\(editingId\)/);
  assert.match(css,/\.admin-listing-editor \.admin-form-grid \{ grid-template-columns: 1fr; \}/);
  assert.match(dashboard,/item\.address \|\| '주소 없음'/);
  assert.doesNotMatch(dashboard,/control\.type === 'checkbox' && value === true/);
  assert.doesNotMatch(html,/id="pf-listings-section"/);
  assert.doesNotMatch(nav,/\['pf-listings','잠실살이에 올리기'\]/);
});

test('listing editor uses the A/B control and layout contracts', () => {
  const html=readFileSync(new URL('../public/admin/dashboard.html',import.meta.url),'utf8');
  const css=readFileSync(new URL('../public/css/admin-redesign.css',import.meta.url),'utf8');
  assert.match(html,/name="fee_basis"[^>]*>[\s\S]*정액 관리비[\s\S]*사용량에 따라 부과[\s\S]*관리비 없음/);
  assert.match(html,/name="move_in_mode"[\s\S]*즉시[\s\S]*날짜 선택/);
  assert.match(html,/data-fee-details[\s\S]*비목별 금액 적기/);
  for (const [step,title] of [[0,'가지고 있는 글이 있으면 붙여 넣으세요'],[1,'집 정보'],[2,'가격'],[3,'사진과 설명'],[4,'어디에 보일까요'],[4,'의뢰 확인']]) assert.match(html,new RegExp(`data-step="${step}"[^>]*><legend>${title}`));
  assert.match(html,/보증금[\s\S]{0,100}0도 가능/);
  assert.doesNotMatch(css,/#property(?:Form|Modal)(?:\s|[.:{>])/);
});
