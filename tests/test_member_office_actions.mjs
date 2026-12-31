import test from 'node:test';
import assert from 'node:assert/strict';
import {canPublish, officeContext, listingCommand, editDraftFromRow, reviewDue} from '../public/jamsilsari/js/memberOfficeActions.mjs';
import {listingChanges} from '../public/jamsilsari/js/officeRequests.mjs';
import {OFFICE_ROLES, ROLE_TASKS} from '../public/js/officeRoles.mjs';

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

test('an assistant asks for approval instead of publishing, and may close a finished listing',()=>{
  const assistant=officeContext({office_id:office,role:'중개보조원'});
  const input={title:'합성 매물',transaction_type:'전세',legal_display:{location:'서울 송파구 잠실동 40, 101동',area:84.5,use:'아파트',floor:7,total_floors:20,rooms:3,baths:2,direction:'남향',direction_basis:'거실 창 기준',approved_on:'2008-09-30',move_in:'즉시',parking:1,parking_basis:'세대당',fee:0,fee_basis:'관리비 없음',deposit:50000},
    mandate_basis:{client_role:'소유자',requested_on:'2026-12-01',scope:'잠실살이에만'},price_basis:{kind:'의뢰인 제시',checked_on:'2026-12-01'},co_brokerage:false,photo_paths:[]};
  assert.equal(listingCommand(agent,null,'post',input,'2026-12-19')[0],'member_post_listing');
  assert.equal(listingCommand(agent,row,'edit',input,'2026-12-19')[0],'member_update_listing');
  const [name,args]=listingCommand(assistant,null,'post',input,'2026-12-19');
  assert.equal(name,'member_request_listing'); assert.equal(args.listing_id,null);
  assert.deepEqual(listingCommand(assistant,row,'edit',input,'2026-12-19'),['member_request_listing',{listing_id:listing,payload:args.payload}]);
  assert.equal(listingCommand(assistant,row,'complete')[0],'member_close_listing');
  for(const action of ['confirm','visit']) assert.equal(listingCommand(assistant,row,action,{visited_on:'2026-12-19',visitor:'합성',scope:'현장'},'2026-12-19'),null);
});

test('a request shows every change, including ones the screen has no name for',()=>{
  const before={title:'합성',transaction_type:'월세',legal_display:{rent:200,fee:5,extra:1},photo_paths:['a.jpg'],co_brokerage:false,description:null};
  assert.deepEqual(listingChanges(before,before),[]);
  assert.deepEqual(listingChanges(before,{...before,legal_display:{rent:2200,extra:2},photo_paths:['b.jpg'],description:'새 설명'}),
    [['월 차임(만원)','200','2,200'],['extra','1','2'],['설명','없음','새 설명'],['관리비(만원)','5','없음'],['사진','지금 사진','다른 사진']]);
});

test('the role table and the commands agree',()=>{
  const context=role=>officeContext({office_id:office,role});
  assert.deepEqual(OFFICE_ROLES.map(role=>canPublish(context(role))),[true,true,false]);
  const rights=Object.fromEntries(ROLE_TASKS.map(([task,...right])=>[task,right]));
  assert.deepEqual(rights['매물 올리기, 내용과 가격 고치기'],['바로','바로','승인 요청']);
  assert.deepEqual(OFFICE_ROLES.map(role=>listingCommand(context(role),row,'confirm')?'됨':'안 됨'),rights['아직 거래할 수 있는지 재확인']);
  assert.deepEqual(OFFICE_ROLES.map(role=>listingCommand(context(role),row,'complete')?'됨':'안 됨'),rights['거래 완료, 내리기']);
});

test('no writes are built for unknown status/action, invalid data or another office',()=>{
  for(const target of [null,{...row,office_id:other},{...row,id:'bogus'},{...row,status:'complete'},{...row,status:'completed'}]) assert.equal(listingCommand(agent,target,'confirm'),null);
  assert.equal(listingCommand(agent,{...row,status:'paused'},'confirm'),null);
  assert.equal(listingCommand(agent,row,'toString'),null);
  assert.equal(listingCommand(agent,row,'visit',{visited_on:'2026-12-20'},'2026-12-19'),null);
  assert.equal(listingCommand(agent,null,'post',{},'2026-12-19'),null);
});
