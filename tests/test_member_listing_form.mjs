import test from 'node:test';
import assert from 'node:assert/strict';
import {hiddenFloorKnown, memberListingPayload, listingDraftFromForm, memberVisitPayload} from '../public/jamsilsari/js/memberListingForm.mjs';

test('visit record accepts only evidence fields and rejects incomplete or future visits',()=>{
  const valid={visited_on:'2026-12-19',visitor:'합성 담당자',scope:'현장 확인'};
  const today='2026-12-19';
  assert.deepEqual(memberVisitPayload({...valid,office_id:'irrelevant'},today),valid);
  for (const invalid of [{visited_on:'2026-12-20'},{visited_on:'2026-02-30'},{visitor:' '},{scope:''},{scope:'가'.repeat(301)}]) {
    assert.equal(memberVisitPayload({...valid,...invalid},today),null);
  }
});
const office='11111111-1111-4111-8111-111111111111';
const base={title:'합성 매물',transaction_type:'월세',legal_display:{location:'서울 송파구 잠실동 40, 합성 101동',area:39,use:'공동주택',floor:3,total_floors:8,move_in:'즉시',rooms:2,baths:1,approved_on:'2011-01-01',parking:0,parking_basis:'세대당',fee:0,fee_basis:'관리비 없음',direction:'남향',direction_basis:'거실',deposit:0,rent:90},mandate_basis:{client_role:'소유자',requested_on:'2026-01-01',scope:'임대차 광고'},price_basis:{kind:'의뢰인 제시',checked_on:'2026-01-01'},co_brokerage:false,photo_paths:[]};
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

test('member ads need a lot number, a parking basis and an itemised flat fee',async()=>{
  const {memberLegalFacts}=await import('../public/jamsilsari/js/legalListing.mjs');
  const flat={...base.legal_display,fee:25,fee_basis:'정액 관리비',fee_items:{공용:15,전기:6,수도:4}};
  const facts=(patch={},drop=[])=>{const d={...flat,...patch};for(const k of drop)delete d[k];const r=memberLegalFacts(d,'월세');return r&&Object.fromEntries(r);};
  assert.equal(facts()['관리비'],'월 25만원 (정액): 공용 15만원 · 전기 6만원 · 수도 4만원');
  assert.equal(facts({fee_items:{공용:10}})['관리비'],'월 25만원 (정액): 공용 10만원 · 비목 미확인 15만원');
  assert.equal(facts({fee_unitemized:true},['fee_items'])['관리비'],'월 25만원 (정액): 비목별 금액을 확인할 수 없음');
  assert.equal(facts({parking:1.2})['주차대수'],'세대당 1.2대');
  assert.equal(facts({parking:950,parking_basis:'건축물대장상 총'})['주차대수'],'건축물대장상 총 950대');
  assert.equal(facts({floor_band:'고층'},['floor'])['층수'],'고층 / 총 8층');
  for(const patch of [{fee_items:{공용:26}},{fee_items:{보증:1}},{fee_items:{}},{fee_items:{공용:null}},{fee_items:[1]},{fee_unitemized:true},{floor_band:'고층'},{floor_band:'옥탑'},
    {parking:1.2,parking_basis:'건축물대장상 총'},{parking_basis:null},{fee_basis:'없음'},{fee:0,fee_basis:'정액 관리비'},{location:'서울 송파구 잠실동 합성'},{location:'서울 송파구 잠실동 101동'}]) assert.equal(facts(patch),null,JSON.stringify(patch));
  assert.equal(facts({},['fee_items']),null);
  const hidden={...base,legal_display:{...flat,fee_unitemized:true}}; delete hidden.legal_display.fee_items;
  assert.equal(convert(hidden),null,'an unitemised fee needs a private reason');
  assert.ok(convert({...hidden,price_basis:{...base.price_basis,note:'고지서에 총액만 표시'}}));
});
test('apartments name the building and metered fees name what they cover',()=>{
  const ad=patch=>convert({...base,legal_display:{...base.legal_display,...patch}});
  assert.equal(ad({location:'서울 송파구 잠실동 40'}),null);
  assert.ok(ad({location:'서울 송파구 잠실동 40, 단일동'}));
  assert.ok(ad({location:'서울 송파구 잠실동 40',use:'단독주택'}));
  const metered={fee:20,fee_basis:'사용량에 따라 부과'};
  assert.equal(ad(metered),null);
  assert.deepEqual(ad({...metered,fee_includes:['전기','수도']}).legal_display.fee_includes,['전기','수도']);
  for(const fee_includes of [[],['보증'],['전기','전기'],'전기']) assert.equal(ad({...metered,fee_includes}),null);
  assert.equal(ad({fee_includes:['전기']}),null);
  const f=new FormData();for(const [k,v] of Object.entries({fee_basis:'사용량에 따라 부과',fee_include_수도:'on'})) f.set(k,v);
  assert.deepEqual(listingDraftFromForm(f).legal_display.fee_includes,['수도']);
});
test('card facts name the management fee',async()=>{
  const {factLine}=await import('../public/jamsilsari/js/complexData.mjs');
  const line=factLine({legal_display:{...base.legal_display,fee:25},legal:[]});
  assert.ok(line.includes('관리비 25만원'),line.join());
});
test('a hidden floor stays in the private record and is always required',()=>{
  const f=new FormData();for(const [k,v] of Object.entries({floor:'3',total_floors:'8',floor_band:'중층'})) f.set(k,v);
  const draft=listingDraftFromForm(f);
  assert.equal('floor' in draft.legal_display,false);
  assert.equal(draft.legal_display.floor_band,'중층');
  assert.equal(draft.mandate_basis.floor_actual,3);
  assert.equal(hiddenFloorKnown(draft),true);
  const {floor,...rest}=base.legal_display;
  const banded={...base,legal_display:{...rest,floor_band:'중층'}};
  assert.equal(convert(banded),null);
  assert.equal(convert({...banded,mandate_basis:{...base.mandate_basis,floor_actual:9}}),null);
  const saved=convert({...banded,mandate_basis:{...base.mandate_basis,floor_actual:3}});
  assert.equal(saved.mandate_basis.floor_actual,3);
  assert.equal(JSON.stringify(saved.legal_display).includes('floor_actual'),false);
});
