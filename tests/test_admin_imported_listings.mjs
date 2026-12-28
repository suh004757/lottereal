import assert from 'node:assert/strict';
import test from 'node:test';
import {importedListingPrefill,importedListingTitle} from '../public/js/adminImportedListings.mjs';

const draft = (facts,checks = [],unit_note = '301호') => importedListingPrefill({facts,checks,unit_note});

test('only mapped facts go into the existing wizard in its units', () => {
  const {values,notes} = draft({address:'예시동 1-1',title:'예시 집',transaction_type:'월세',deposit:0,rent:45,
    area:25.5,fee:70000,rooms:'분리형 원룸 (방1,거실1)',floor:'3층',total_floors:'5층',move_in:'2099년 2월 3일 이후',
    office_verified:true,unit_note:'301호',households:15,options:['예시 옵션']});
  assert.deepEqual(values,{address:'예시동 1-1',title:'예시동 전용 25.5㎡ 월세',transactionType:'월세',deposit:0,monthlyRent:45,
    area:25.5,fee:7,rooms:'1',floor:3,total_floors:5,move_in_mode:'date',move_in_date:'2099-02-03'});
  assert.deepEqual(notes,[]);
});

test('checks block the mapped controls, including a jeonse deposit and move mode', () => {
  const fields = ['deposit','approved_on','move_in','title','households'];
  const {values,notes} = draft({transaction_type:'전세',deposit:45000,price:70000,approved_on:'2015',
    move_in:'즉시',title:'신축급',households:10,parking:0},fields.map(field => ({field,reason:'예시 이유'})));
  assert.deepEqual(values,{transactionType:'전세',parking:0});
  assert.deepEqual(notes.map(note => note.name),['price','approved_on','move_in_mode','title','']);
});

test('unit numbers, invalid dates, and unknown layouts are not filled', () => {
  const {values,notes} = draft({address:'예시동 1-1 ３０１호',description:'예시 301',approved_on:'2099-02-31',rooms:'모름'});
  assert.deepEqual(values,{});
  assert.deepEqual(notes.map(note => note.name),['address','approved_on','rooms']);
});

test('publish title is rebuilt from facts and source copy is not prefilled', () => {
  assert.equal(importedListingTitle({address:'서울 송파구 예시동 1-1',area:42.5,transaction_type:'전세'}),'예시동 전용 42.5㎡ 전세');
  const {values} = draft({address:'예시동 1-1',area:42.5,transaction_type:'전세',title:'초역세권 급매',description:'광고 문구'});
  assert.equal(values.title,'예시동 전용 42.5㎡ 전세');
  assert.equal(Object.hasOwn(values,'description'),false);
  assert.equal(Object.hasOwn(values,'landlord_consent'),false);
  assert.equal(Object.hasOwn(values,'images'),false);
});
