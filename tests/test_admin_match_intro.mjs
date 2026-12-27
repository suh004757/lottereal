import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIntroCandidates,introMessage,introState,loadIntroPages} from '../public/js/adminMatchIntro.mjs';
import {prepareSeekListings} from '../public/js/adminSeekMatch.mjs';

const seek = {id:'seek',status:'searching',transaction_type:'월세',places:['문정동'],budget_manwon:10000,monthly_rent_manwon:100};
const request = {id:'target',transaction_type:'월세',property_type:'아파트',address_text:'문정동 101동 902호',district:'문정동',deposit_manwon:10000,monthly_rent_manwon:100};
const state = {seek_id:'seek',source:'request',target_id:'target',price_key:'10000/100',decision:'introduce',decided_at:'2026-12-01T00:00:00Z',revision:1,owner_confirmed_at:null,outcome:null,reason:null};
const now = Date.parse('2026-12-08T00:00:00Z');
const build = (overrides = {}) => buildIntroCandidates({seeks:[seek],listings:[],requests:[request],states:[],complexes:[],...overrides},now);

test('requests and listings use the same trade, place and amount rule',() => {
  const listings = prepareSeekListings([{id:'target',title:'시험',property_type:'월세',deposit:10000,monthly_rent:100,district:'문정동',visibility:'롯데부동산'}],[]);
  const {pending,near} = build({listings,requests:[request,{...request,id:'near',monthly_rent_manwon:110},{...request,id:'over',monthly_rent_manwon:111},{...request,id:'rejected',status:'rejected'},{...request,id:'published',published_listing_id:'linked'}]});
  assert.deepEqual(pending.map(c => c.source),['listing','request']);
  assert.deepEqual(near.map(c => c.targetId),['near']);
  assert.equal(build({seeks:[{...seek,status:'done'}]}).pending.length,0);
  assert.match(introMessage(pending[1]),/문정동 월세/);
  assert.doesNotMatch(introMessage(pending[1]),/101동|902호/);
});

test('skip and mismatch suppress the pair until its price changes',() => {
  for (const change of [{decision:'skip'},{outcome:'mismatch',reason:'price'}]) {
    const states = [{...state,...change}];
    assert.deepEqual(build({states}),{pending:[],near:[],history:[]});
    const {pending} = build({states,requests:[{...request,monthly_rent_manwon:99}]});
    assert.equal(pending[0].priceKey,'10000/99');
    assert.equal(pending[0].state.revision,1);
  }
});

test('later does not reopen early even with a new price; seven days is inclusive',() => {
  const later = {...state,decision:'later'};
  assert.equal(introState(later,'10000/99',now-1),'hidden');
  assert.equal(introState(later,'10000/99',now),'pending');
  assert.equal(build({states:[later]}).pending.length,1);
  assert.equal(build({states:[state]}).history.length,1);
});

test('admin RPC returns JSON arrays, even for the last empty page',async () => {
  const pages = [];
  const rpc = async (name,{p_kind,p_offset}) => {
    assert.equal(name,'pf_admin_match_intro_page');assert.equal(p_kind,'states');
    pages.push(p_offset);
    return p_offset === 0 ? Array.from({length:50},(_,n)=>({...state,target_id:`target${n}`})) : [];
  };
  assert.equal((await loadIntroPages({rpc},'states')).length,50);
  assert.deepEqual(pages,[0,50]);
  await assert.rejects(loadIntroPages({rpc:async()=>[state,state]},'states'),/Invalid introduction row/);
});
