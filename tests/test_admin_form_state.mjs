import assert from 'node:assert/strict';
import test from 'node:test';
import {listingFormSnapshot, hasUnsavedListingChanges, validateListingFields} from '../public/js/adminFormState.mjs';

test('dirty state compares listing values without discarding hidden prices', () => {
  const initial = listingFormSnapshot({title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',price:'90000'});
  assert.equal(hasUnsavedListingChanges(initial,{title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',price:'90000'}),false);
  assert.equal(hasUnsavedListingChanges(initial,{title:'집',transactionType:'전세',deposit:'1000',monthlyRent:'80',price:'90000'}),true);
});

test('dirty state tracks listing disclosure choices and confirmation checks', () => {
  const initial = listingFormSnapshot({floor_band:'저층',parking_basis:'세대당',fee_item_공용:'5',fee_unitemized:false,office_verified:false});
  assert.equal(hasUnsavedListingChanges(initial,{floor_band:'중층',parking_basis:'세대당',fee_item_공용:'5',fee_unitemized:false,office_verified:false}),true);
  assert.equal(hasUnsavedListingChanges(initial,{floor_band:'저층',parking_basis:'건축물대장상 총',fee_item_공용:'5',fee_unitemized:false,office_verified:false}),true);
  assert.equal(hasUnsavedListingChanges(initial,{floor_band:'저층',parking_basis:'세대당',fee_item_공용:'6',fee_unitemized:false,office_verified:false}),true);
  assert.equal(hasUnsavedListingChanges(initial,{floor_band:'저층',parking_basis:'세대당',fee_item_공용:'5',fee_unitemized:false,office_verified:true}),true);
});

test('validation returns messages beside the fields that need attention', () => {
  assert.deepEqual(validateListingFields({title:'',transactionType:'',price:'',deposit:'',monthlyRent:'',address:'',contactEmail:'bad'}),{
    title:'매물 이름을 입력해 주세요.',
    transactionType:'거래 종류를 선택해 주세요.',
    contactEmail:'이메일 주소를 확인해 주세요.'
  });
  assert.deepEqual(validateListingFields({title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',address:'잠실동',contactEmail:'a@b.kr'}),{});
});

test('a stand-in price of 1만원 is refused for 매매 and 전세', () => {
  const base = {title:'집',price:'1',deposit:'',monthlyRent:'',address:'잠실동 1',contactEmail:''};
  assert.match(validateListingFields({...base,transactionType:'매매'}).price,/실제 가격/);
  assert.match(validateListingFields({...base,transactionType:'전세'}).price,/실제 가격/);
  assert.equal(validateListingFields({...base,transactionType:'매매',price:'35000'}).price,undefined);
});
