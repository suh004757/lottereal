import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {saveBuildingTransfer,takeBuildingTransfer,clearBuildingTransfers} from '../public/js/buildingTransfer.mjs';
import {complexAutofill,validateRequest} from '../public/jamsilsari/js/listingRequestForm.mjs';

class StorageFixture {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key,value) { this.values.set(key,String(value)); }
  removeItem(key) { this.values.delete(key); }
  key(index) { return [...this.values.keys()][index] ?? null; }
  get length() { return this.values.size; }
}

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';

beforeEach(() => { globalThis.sessionStorage = new StorageFixture(); });

test('building handoffs require and remain bound to one account', () => {
  assert.equal(saveBuildingTransfer('lookup',{address:'서울 송파구 잠실동 1'}),false);
  assert.equal(saveBuildingTransfer('lookup',{address:'서울 송파구 잠실동 1'},first),true);
  assert.equal(takeBuildingTransfer('lookup',second),null);
  assert.equal(takeBuildingTransfer('lookup',first),null,'an account mismatch consumes the stale handoff');
  assert.equal(saveBuildingTransfer('customer',{address:'서울 송파구 잠실동 2'},first),true);
  assert.equal(takeBuildingTransfer('customer',first)?.address,'서울 송파구 잠실동 2');
  assert.equal(saveBuildingTransfer('office',{address:'서울 송파구 잠실동 3'},first),true);
  clearBuildingTransfers();
  assert.equal(takeBuildingTransfer('office',first),null);
});

test('complex changes clear only prior autofill and preserve manual values', () => {
  const els = complexAutofill('잠실엘스',{district:'',address_text:''});
  assert.deepEqual(els.values,{district:'잠실동',address_text:'서울특별시 송파구 올림픽로 99 잠실엘스'});
  const edited = complexAutofill('파크리오',{district:els.values.district,address_text:'직접 적은 주소'},els.autofilled);
  assert.deepEqual(edited.values,{district:'신천동',address_text:'직접 적은 주소'});
  const cleared = complexAutofill('',edited.values,edited.autofilled);
  assert.deepEqual(cleared.values,{district:'',address_text:'직접 적은 주소'});
});

test('request payload preserves selected complex and government area precision', () => {
  const result = validateRequest({transaction_type:'전세',property_type:'아파트',complex_name:'잠실엘스',address_text:'서울 송파구 잠실동 1',district:'잠실동',
    deposit_manwon:'50000',area_m2:'84.123456',owner_role:'소유자',owner_name:'시험',owner_phone:'01000000000',
    privacy_consent:true,optional_consent:true,brokerage_consent:true});
  assert.deepEqual(result.errors,{});
  assert.equal(result.payload.complex_name,'잠실엘스');
  assert.equal(result.payload.area_m2,84.123456);
});
