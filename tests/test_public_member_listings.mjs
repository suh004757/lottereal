import test from 'node:test';
import assert from 'node:assert/strict';
import {MEMBER_LISTINGS_ENABLED} from '../public/jamsilsari/js/config.mjs';
import {fetchPublicMemberListings, fetchPublicMemberListing} from '../public/jamsilsari/js/publicMemberListings.mjs';

test('inquiry routing requires a strict opt-in and a boolean cooperation flag',async()=>{
  const {memberInquiryRoute}=await import('../public/jamsilsari/js/memberPublicPage.mjs');
  const {MEMBER_INQUIRY_ROUTING_ENABLED}=await import('../public/jamsilsari/js/config.mjs');
  assert.equal(MEMBER_INQUIRY_ROUTING_ENABLED,false);
  for (const value of [undefined,null,false,0,1,'true',[],{}]) assert.equal(memberInquiryRoute(value,true),'office');
  assert.equal(memberInquiryRoute(true),'office');
  assert.equal(memberInquiryRoute(true,'true'),'office');
  assert.equal(memberInquiryRoute(true,true),'operator');
});

test('release switch defaults off and disabled reads do not touch Supabase',async()=>{
  assert.equal(MEMBER_LISTINGS_ENABLED,false);
  const client={from(){assert.fail('Unexpected member listing request');}};
  assert.deepEqual(await fetchPublicMemberListings(client),[]);
  assert.deepEqual(await fetchPublicMemberListings(client,{enabled:'true'}),[]);
});

test('detail does not query disabled or malformed identifiers and uses an exact lookup',async()=>{
  const deny={from(){assert.fail('Unexpected detail request');}};
  const id='11111111-1111-4111-8111-111111111111';
  assert.equal(await fetchPublicMemberListing(deny,id),null);
  assert.equal(await fetchPublicMemberListing(deny,'not-a-listing',{enabled:true}),null);
  const row={id};
  const client={from(name){assert.equal(name,'pf_public_member_listings');return {select(fields){assert.equal(fields.includes('*'),false);return {eq(column,value){assert.deepEqual([column,value],['id',id]);return {maybeSingle:async()=>({data:row,error:null})};}};}};}};
  assert.deepEqual(await fetchPublicMemberListing(client,id,{enabled:true}),row);
});

test('enabled reads use a fixed public projection and only a missing relation is optional',async()=>{
  function client(result){return {from(name){assert.equal(name,'pf_public_member_listings');return {select(fields){assert.equal(fields.includes('*'),false);assert.equal(fields.includes('mandate_basis'),false);assert.equal(fields.includes('registered_phone'),true);return {order(){return this;},limit(){return Promise.resolve(result);}};}};}};}
  assert.deepEqual(await fetchPublicMemberListings(client({data:[],error:null}),{enabled:true}),[]);
  assert.deepEqual(await fetchPublicMemberListings(client({error:{code:'PGRST205'}}),{enabled:true}),[]);
  await assert.rejects(fetchPublicMemberListings(client({error:{code:'42501'}}),{enabled:true}));
});

test('photo upload stays off until the private bucket and a public delivery path exist',async()=>{
  const {MEMBER_PHOTOS_ENABLED}=await import('../public/jamsilsari/js/config.mjs');
  assert.equal(MEMBER_PHOTOS_ENABLED,false);
});

test('photo metadata is requested and converted to proxy URLs only under the strict photo switch',async()=>{
  const id='11111111-1111-4111-8111-111111111111';
  const office='22222222-2222-4222-8222-222222222222';
  const photo='33333333-3333-4333-8333-333333333333';
  const row={id,photo_paths:[`member/${office}/${photo}.jpg`]};
  let selected='';
  const client={from(){return {select(fields){selected=fields;return {order(){return this;},limit(){return Promise.resolve({data:[row],error:null});}};}};}};
  const without=await fetchPublicMemberListings(client,{enabled:true,photosEnabled:false,photoBaseUrl:'http://127.0.0.1:44321'});
  assert.equal(selected.includes('photo_paths'),false);
  assert.equal('images' in without[0],false);
  const withPhotos=await fetchPublicMemberListings(client,{enabled:true,photosEnabled:true,photoBaseUrl:'http://127.0.0.1:44321'});
  assert.equal(selected.includes('photo_paths'),true);
  assert.deepEqual(withPhotos[0].images,[`http://127.0.0.1:44321/functions/v1/member-photo/${id}/${photo}`]);
  assert.equal('photo_paths' in withPhotos[0],false);
});

test('mixed inventory is ordered by confirmation time only, without a boost for visits or our own office',async()=>{
  const {filterRows}=await import('../public/jamsilsari/js/browseFilters.mjs');
  const operator={id:'a',status:{tier:'site_visit',verifiedAt:'2026-11-20'},legalDisplay:{price:350000,area:59},transaction_type:'매매'};
  const member={id:'b',last_confirmed_at:'2026-11-21',legal_display:{price:330000,area:84},transaction_type:'매매'};
  for (const sort of [undefined,'price','area']) assert.deepEqual(filterRows([operator,member],{sort},[]),[member,operator]);
});
