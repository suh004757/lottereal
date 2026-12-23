import assert from 'node:assert/strict';
import test from 'node:test';
import {listingFormSnapshot, hasUnsavedListingChanges, validateListingFields} from '../public/js/adminFormState.mjs';

test('dirty state compares listing values without discarding hidden prices', () => {
  const initial = listingFormSnapshot({title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',price:'90000'});
  assert.equal(hasUnsavedListingChanges(initial,{title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',price:'90000'}),false);
  assert.equal(hasUnsavedListingChanges(initial,{title:'집',transactionType:'전세',deposit:'1000',monthlyRent:'80',price:'90000'}),true);
});

test('validation returns messages beside the fields that need attention', () => {
  assert.deepEqual(validateListingFields({title:'',transactionType:'',price:'',deposit:'',monthlyRent:'',address:'',contactEmail:'bad'}),{
    title:'매물 이름을 입력해 주세요.',
    transactionType:'거래 종류를 선택해 주세요.',
    contactEmail:'이메일 주소를 확인해 주세요.'
  });
  assert.deepEqual(validateListingFields({title:'집',transactionType:'월세',deposit:'1000',monthlyRent:'80',address:'잠실동',contactEmail:'a@b.kr'}),{});
});
