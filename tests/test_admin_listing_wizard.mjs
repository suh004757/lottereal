import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestedChannel} from '../public/js/adminListingWizard.mjs';
import {listingDraftStorage} from '../public/js/adminListingDraft.mjs';

test('local residential and known roads suggest Jamsilsari without inventing an address', () => {
  assert.equal(suggestedChannel({address:'서울 송파구 잠실동 1',use:'공동주택(아파트)'})[0],'jamsilsari');
  assert.equal(suggestedChannel({address:'서울 송파구 올림픽로 99',use:'아파트',complexDong:'잠실동'})[0],'jamsilsari');
  assert.equal(suggestedChannel({address:'서울 송파구 잠실동 1',use:'사무실'})[0],'lotte');
  assert.equal(suggestedChannel({address:'서울 송파구 삼전동 1',use:'주택'})[0],'jamsilsari');
});

test('draft excludes sensitive fields and confirmation evidence; expiration and unavailable storage are safe', () => {
  const memory = new Map();
  let time = 100;
  const store = listingDraftStorage(() => ({getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)}), () => time);
  const privateValues = Object.fromEntries(['pasteText','images','contactName','contactEmail','visitor','description','visit_evidence','office_verified','price_confirmed','landlord_consent','delegation_confirmed','advertising_custom','requested_on'].map(name => [name,'exclude']));
  store.write({...privateValues,price:'12'},3,'lotte');
  assert.deepEqual(store.read(),{values:{price:'12'},step:3,channel:'lotte'});
  time += 7 * 864e5;
  assert.equal(store.read(),null);
  assert.equal(memory.size,0);
  const unavailable = listingDraftStorage(() => {throw new Error('disabled');});
  unavailable.write({title:'시험'},1,'');
  assert.equal(unavailable.read(),null);
});
