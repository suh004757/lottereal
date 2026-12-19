import test from 'node:test';
import assert from 'node:assert/strict';
import {memberListingPayload, listingDraftFromForm, memberVisitPayload} from '../public/jamsilsari/js/memberListingForm.mjs';

test('visit record accepts only evidence fields and rejects incomplete or future visits',()=>{
  const valid={visited_on:'2026-12-19',visitor:'합성 담당자',scope:'현장 확인'};
  const today='2026-12-19';
  assert.deepEqual(memberVisitPayload({...valid,office_id:'irrelevant'},today),valid);
  for (const invalid of [{visited_on:'2026-12-20'},{visited_on:'2026-02-30'},{visitor:' '},{scope:''},{scope:'가'.repeat(301)}]) {
    assert.equal(memberVisitPayload({...valid,...invalid},today),null);
  }
});
const office='11111111-1111-4111-8111-111111111111';
const base={title:'합성 매물',transaction_type:'월세',legal_display:{location:'잠실동 합성 소재지',area:39,use:'공동주택',floor:3,total_floors:8,move_in:'즉시',rooms:2,baths:1,approved_on:'2011-01-01',parking:0,fee:0,fee_basis:'없음',direction:'남향',direction_basis:'거실',deposit:0,rent:90},mandate_basis:{client_role:'소유자',requested_on:'2026-01-01',scope:'임대차 광고'},price_basis:{kind:'의뢰인 제시',checked_on:'2026-01-01'},co_brokerage:false,photo_paths:[]};
const convert=x=>memberListingPayload(x,{officeId:office,today:'2026-12-19'});
test('form conversion preserves explicit zero, omits blank amounts, and ignores unrelated fields',()=>{
  const fields=new FormData();
  for(const [key,value] of Object.entries({title:' 합성 매물 ',transaction_type:'월세',deposit:'0',rent:'',area:'39.5',price:'5000',office_id:office})) fields.set(key,value);
  const draft=listingDraftFromForm(fields);
  assert.equal(draft.title,'합성 매물');
  assert.equal(draft.legal_display.deposit,0);
  assert.equal(draft.legal_display.area,39.5);
  assert.equal(draft.legal_display.rent,null);
  assert.equal('price' in draft.legal_display,false);
  assert.equal('office_id' in draft,false);
  assert.equal(draft.co_brokerage,false);
});
test('complete legal display and dated evidence produce the exact RPC payload',()=>assert.deepEqual(convert(base),base));
test('missing mandatory facts or evidence yield no payload',()=>{
  for(const legal of [{fee:null},{bath:0,baths:null},{rent:''},{location:'송파동 22호'}]) assert.equal(convert({...base,legal_display:{...base.legal_display,...legal}}),null);
  for(const [k,v] of [['mandate_basis',{...base.mandate_basis,requested_on:'2027-01-01'}],['mandate_basis',{...base.mandate_basis,client_role:'공동중개사무소'}],['price_basis',{kind:'기타',checked_on:'2026-01-02'}],['price_basis',{kind:'의뢰인 제시',checked_on:'2026-02-30'}],['photo_paths',['member/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.webp']],['co_brokerage','false']]) assert.equal(convert({...base,[k]:v}),null);
});
