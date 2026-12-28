import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {receiptStatusLink,requestStatusEnabled,submitListingRequest,submitSeek} from '../public/jamsilsari/js/requestStatusIntegration.mjs';

const token = 'a'.repeat(64);

test('status links use the same private fragment from either form or admin',()=>{
  const url = new URL(receiptStatusLink(token));
  assert.match(url.pathname,/\/jamsilsari\/status\.html$/);
  assert.equal(url.search,'');
  assert.equal(url.hash,`#${token}`);
  assert.equal(receiptStatusLink('not a token'),null);
});

test('missing or failed optional probe leaves legacy intake available',async()=>{
  assert.equal(await requestStatusEnabled({rpc:async()=>({data:true})}),true);
  assert.equal(await requestStatusEnabled({rpc:async()=>({error:{code:'PGRST202'}})}),false);
  assert.equal(await requestStatusEnabled({rpc:async()=>{throw new Error('network');}}),false);
});

test('intake falls back before a write only, never on an ambiguous result',async()=>{
  const calls = [];
  const client = {
    rpc:async name=>{
      calls.push(name);
      if (name.endsWith('with_status')) throw new Error('network');
      return {data:null};
    },
    from:name=>({insert:async()=>{calls.push(name);return {data:null};}}),
  };
  assert.equal(await submitSeek(client,{},false),null);
  assert.equal(await submitListingRequest(client,{},false),null);
  await assert.rejects(submitSeek(client,{},true),/network/);
  await assert.rejects(submitListingRequest(client,{},true),/network/);
  assert.deepEqual(calls,['pf_submit_seek','pf_listing_requests','pf_submit_seek_with_status','pf_submit_listing_request_with_status']);
});

test('owner intake sends exactly the parameters the database function accepts',async()=>{
  const sql = readFileSync(new URL('../docs/platform/apply-066-request-complex-area.sql',import.meta.url),'utf8');
  const signature = sql.match(/create (?:or replace )?function public\.pf_submit_listing_request_with_status\(([^)]*)\)/)[1];
  let sent;
  const client = {rpc:async (name,args)=>{sent = args;return {data:{token}};}};
  assert.equal(await submitListingRequest(client,{transaction_type:'매매',price_manwon:1},true),token);
  assert.deepEqual(Object.keys(sent).sort(),signature.match(/\bp_\w+/g).sort());
  assert.equal(sent.p_transaction_type,'매매');
  assert.equal(sent.p_deposit_manwon,null);
});
