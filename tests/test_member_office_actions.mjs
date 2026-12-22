import test from 'node:test';
import assert from 'node:assert/strict';
import {officeContext, listingCommand, editDraftFromRow, reviewDue} from '../public/jamsilsari/js/memberOfficeActions.mjs';

test('reconfirmation badge uses the exact 25-day boundary and only active listings',()=>{
  const end=Date.parse('2026-12-19T12:00:00Z');
  const row={status:'active',last_confirmed_at:'2026-11-24T12:00:00Z'};
  assert.equal(reviewDue(row,end-1),false);
  assert.equal(reviewDue(row,end),true);
  assert.equal(reviewDue({...row,status:'paused'},end),false);
  assert.equal(reviewDue({...row,last_confirmed_at:null},end),false);
  assert.equal(reviewDue({...row,last_confirmed_at:'bad'},end),false);
});

const office='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const listing='33333333-3333-4333-8333-333333333333';
const row={id:listing,office_id:office,status:'active'};
const agent=officeContext({office_id:office,role:'소속공인중개사'});

test('office context rejects missing, malformed and unexpected role responses',()=>{
  for (const x of [null,[],{id:office,role:'대표'},{office_id:office,role:'admin'},{office_id:'bad',role:'대표'}]) assert.equal(officeContext(x),null);
  assert.deepEqual(officeContext({office_id:office,role:'중개보조원',unexpected:true}),{officeId:office,role:'중개보조원'});
});

test('edit preserves existing media and description, without accepting forged ownership',()=>{
  const stored={...row,title:'합성',description:'기존 설명',photo_paths:[`member/${office}/${listing}.jpg`],legal_display:{deposit:0,location:'잠실동 합성'}};
  const draft=editDraftFromRow(agent,stored);
  assert.equal(draft.legal_display.deposit,0);
  assert.deepEqual(draft.photo_paths,stored.photo_paths);
  assert.equal(draft.description,'기존 설명');
  assert.equal(editDraftFromRow(agent,{...stored,office_id:other}),null);
  assert.equal(editDraftFromRow(agent,{...stored,photo_paths:null}),null);
});

test('only valid fixed RPC commands are built and parameters stay separate',()=>{
  assert.deepEqual(listingCommand(agent,row,'confirm'),['member_confirm_listing',{listing_id:listing}]);
  assert.deepEqual(listingCommand(agent,row,'complete'),['member_close_listing',{listing_id:listing,new_status:'completed',source:'deal_completed'}]);
  assert.deepEqual(listingCommand(agent,row,'withdraw'),['member_close_listing',{listing_id:listing,new_status:'unlisted',source:'mandate_withdrawn'}]);
  assert.deepEqual(listingCommand(agent,row,'visit',{visited_on:'2026-12-19',visitor:'합성',scope:'현장 확인'},'2026-12-19'),['member_record_visit',{listing_id:listing,visit:{visited_on:'2026-12-19',visitor:'합성',scope:'현장 확인'}}]);
});

test('no writes are built for assistant, unknown status/action, invalid data or another office',()=>{
  const assistant=officeContext({office_id:office,role:'중개보조원'});
  for(const action of ['confirm','complete','withdraw','visit','post','edit']) assert.equal(listingCommand(assistant,row,action),null);
  for(const target of [null,{...row,office_id:other},{...row,id:'bogus'},{...row,status:'complete'},{...row,status:'completed'}]) assert.equal(listingCommand(agent,target,'confirm'),null);
  assert.equal(listingCommand(agent,{...row,status:'paused'},'confirm'),null);
  assert.equal(listingCommand(agent,row,'toString'),null);
  assert.equal(listingCommand(agent,row,'visit',{visited_on:'2026-12-20'},'2026-12-19'),null);
  assert.equal(listingCommand(agent,null,'post',{},'2026-12-19'),null);
});
