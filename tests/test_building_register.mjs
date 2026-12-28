import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingRegisterHandler} from '../supabase/functions/building-register/handler.mjs';
import {normalizeTitles, parseLookup} from '../supabase/functions/building-register/policy.mjs';
import {parcelFromAddress,specificUse} from '../public/js/buildingRegister.mjs';
import {buildingListingValues} from '../public/js/buildingTransfer.mjs';

test('both entry points keep the specific housing use', () => {
  const building = {mainUse:'공동주택',otherUse:'공동 주택(다세대 주택)'};
  assert.equal(specificUse(building),'공동주택(다세대주택)');
  assert.equal(buildingListingValues({building},'address').use,'공동주택(다세대주택)');
  assert.equal(specificUse({mainUse:'공동주택',otherUse:'아파트 및 부대시설'}),'공동주택(아파트)');
  assert.equal(specificUse({mainUse:'제2종근린생활시설',otherUse:'다가구주택'}),'제2종근린생활시설');
  assert.equal(specificUse({mainUse:'공동주택',otherUse:null}),'공동주택');
});

const key = 'fixture+only=/not-valid';
const actor = '00000000-0000-4000-8000-000000000001';
const body = {dong:'잠실동',lot:'산 9999-9999'};
const title = {mainAtchGbCd:'0',bldNm:'시험 건물',dongNm:'A동',mainPurpsCdNm:'공동주택',etcPurps:'아파트',grndFlrCnt:'5',ugrndFlrCnt:1,
  useAprDay:'20240229',hhldCnt:'10',fmlyCnt:0,indrAutoUtcnt:1,oudrAutoUtcnt:2,indrMechUtcnt:3,oudrMechUtcnt:4,rideUseElvtCnt:2,emgenUseElvtCnt:1};
const unit = {exposPubuseGbCd:'1',hoNm:'09909호',dongNm:'A동',area:'31.25',flrNo:'1',flrGbCd:'10'};
const page = (rows,count = rows.length) => Response.json({response:{header:{resultCode:'00'},body:{totalCount:count,items:{item:rows.length > 1 ? rows : rows[0] ?? ''}}}});

function fixture({titles = [title], areas = [], answer, cached = [], limits = {}, governmentKey = encodeURIComponent(key), badAuth = false} = {}) {
  const counts = [], pages = [], writes = [], delays = [], filters = [];
  const handler = createBuildingRegisterHandler({base:'https://db.example.invalid',anonKey:'fixture-anon',serviceKey:'fixture-role',governmentKey,
    sleep:async ms => delays.push(ms), now:() => Date.parse('2026-06-01T00:00:00Z'),async fetchImpl(url,options) {
      if (url.pathname === '/auth/v1/user') return badAuth ? new Response('',{status:401}) : Response.json({id:actor});
      if (url.pathname.endsWith('/building_register_take_quota')) {
        const args = JSON.parse(options.body);
        assert.equal(args.p_user_id,actor);
        counts.push(args.p_kind);
        return Response.json(limits[args.p_kind] || 'allowed');
      }
      if (url.pathname.endsWith('/building_register_cache')) {
        if (options.method === 'POST') {writes.push(JSON.parse(options.body)); return new Response(null,{status:204});}
        filters.push(Object.fromEntries(url.searchParams));
        return Response.json(cached);
      }
      assert.equal(url.host,'apis.data.go.kr');
      const isTitle = url.pathname.endsWith('/getBrTitleInfo');
      assert.ok(isTitle || url.pathname.endsWith('/getBrExposPubuseAreaInfo'));
      assert.equal(options.redirect,'error');
      const params = Object.fromEntries(url.searchParams);
      assert.deepEqual(params,{serviceKey:key,sigunguCd:'11710',bjdongCd:'10100',platGbCd:'1',bun:'9999',ji:'9999',numOfRows:'100',pageNo:params.pageNo,_type:'json'});
      pages.push([isTitle,Number(params.pageNo)]);
      if (answer) return answer(url,pages.length);
      return page(isTitle ? titles : areas);
    }});
  const call = (payload = body, headers = {Authorization:'Bearer fixture'}, method = 'POST') => handler(new Request('https://edge.example.invalid/building-register',{
    method, headers, ...(method === 'POST' ? {body:JSON.stringify(payload)} : {}),
  }));
  return {call,counts,pages,writes,delays,filters};
}

test('strict address parts, Songpa boundary, normalized title values and no guessing', () => {
  assert.deepEqual(parcelFromAddress('서울 송파구 잠실동 산 9999-9999, A동'),{...body,buildingDong:'A동'});
  assert.deepEqual(parcelFromAddress('서울 강남구 잠실동 9999'),{outside:true});
  for (const malformed of ['서울 송파구 시험로 123','잠실동 10000','잠실동 12--3','잠실동 12, 9909호']) assert.equal(parcelFromAddress(malformed),null);
  assert.deepEqual(parseLookup({dong:'마천동',lot:'1'}).parcel,{bjdongCd:'11400',platGbCd:'0',bun:'0001',ji:'0000'});
  assert.equal(parseLookup({dong:'삼성동',lot:'1'}).error,'district');
  assert.equal(parseLookup({...body,url:'https://example.invalid'}).error,'input');
  assert.deepEqual(normalizeTitles([title]),[{name:'시험 건물',dong:'A동',mainUse:'공동주택',otherUse:'아파트',aboveFloors:5,belowFloors:1,
    approvalDate:'2024-02-29',households:10,families:0,parking:10,elevators:3}]);
  assert.equal(normalizeTitles([{...title,indrAutoUtcnt:0,oudrAutoUtcnt:0,indrMechUtcnt:0,oudrMechUtcnt:0}])[0].parking,'대장에 없음');
  assert.equal(normalizeTitles([{...title,oudrMechUtcnt:'',useAprDay:'20230229'}])[0].parking,null);
  assert.equal(normalizeTitles([{...title,useAprDay:'20230229'}])[0].approvalDate,null);
});

test('verified identity, closed customer, limits, missing key and cache accounting', async () => {
  const preflight = await fixture().call(body,{},'OPTIONS');
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),'*');
  assert.equal((await fixture({badAuth:true}).call()).status,401);
  assert.equal((await fixture().call(body,{})).status,401);
  for (const [kind,code,status] of [['lookup','forbidden',403],['lookup','user_limit',429],['upstream','global_limit',429]]) {
    const f = fixture({limits:{[kind]:code}});
    const r = await f.call();
    assert.equal(r.status,status);
    assert.equal((await r.json()).error,code);
    assert.deepEqual(f.pages,[]);
  }
  assert.equal((await (await fixture({governmentKey:''}).call()).json()).error,'preparing');
  const f = fixture({cached:[{buildings:normalizeTitles([title])}],limits:{upstream:'global_limit'}});
  assert.equal((await f.call()).status,200);
  assert.deepEqual(f.counts,['lookup']);
  assert.deepEqual(f.pages,[]);
  assert.equal(f.filters[0].fetched_at,'gt.2026-05-02T00:00:00.000Z');
});

test('multiple main buildings require a choice, duplex and no matching unit', async () => {
  const titles = [title,{...title,bldNm:'부속 시험',mainAtchGbCd:1},{...title,bldNm:'시험 2',dongNm:'B동'}];
  const areas = [unit,{...unit,flrNo:2,flrGbCd:'20',area:14.5},{...unit,dongNm:'B동',area:29},{...unit,exposPubuseGbCd:2,area:42},unit];
  const f = fixture({titles,areas});
  const first = await (await f.call({...body,buildingDong:'A동',unit:'9909'})).json();
  assert.equal(first.buildings.length,2);
  assert.equal(first.selected,null);
  assert.deepEqual(first.units,[]);
  assert.deepEqual(f.pages,[[true,1]]);
  const chosen = await (await f.call({...body,buildingDong:'A동',buildingIndex:0,unit:'9909'})).json();
  assert.equal(chosen.selected,0);
  assert.deepEqual(chosen.units,[{floor:-1,area:31.25},{floor:2,area:14.5}]);
  const noUnit = await (await f.call({...body,buildingDong:'B동',buildingIndex:1,unit:'9920'})).json();
  assert.deepEqual(noUnit.units,[]);
  assert.equal(/unit|hoNm|9909|31\.25/.test(JSON.stringify(f.writes)),false);
  assert.deepEqual(f.counts,['lookup','upstream','lookup','upstream','upstream','lookup','upstream','upstream']);
});

test('provider pagination, XML retry cap and non-leaking errors and titles', async () => {
  const f = fixture({answer:(url,attempt) => attempt <= 2 ? new Response(`<xml>${url}</xml>`) :
    url.searchParams.get('pageNo') === '1' ? page(Array(100).fill({...title,bldNm:String(url),etcPurps:encodeURIComponent(key)}),101) : page([title],101)});
  const r = await f.call();
  assert.equal(r.status,200);
  assert.equal((await r.json()).buildings.length,101);
  assert.deepEqual(f.pages,[[true,1],[true,1],[true,1],[true,2]]);
  assert.deepEqual(f.delays,[200,400]);
  assert.equal(f.writes[0].buildings[0].name,null);
  assert.equal(f.writes[0].buildings[0].otherUse,null);
  for (const answer of [url => new Response(`${url}`), url => {throw Error(String(url));},
    url => Response.json({response:{header:{resultCode:'99',resultMsg:String(url)}}}), () => Response.json({response:{header:{resultCode:'00'},body:{totalCount:1,items:{}}}})]) {
    const failed = fixture({answer});
    const response = await failed.call();
    assert.equal(response.status,503);
    const text = await response.text();
    assert.equal(text.includes(key) || text.includes(encodeURIComponent(key)) || text.includes('apis.data.go.kr'),false);
    assert.equal(failed.writes.length,0);
    assert.equal(failed.counts.length,failed.pages.length + 1);
    assert.equal(failed.pages.length,4);
  }
});

test('retried timeout, short pages and unit failure preserve title', async () => {
  const f = fixture({answer:(url,attempt) => {
    if (attempt === 1 || url.pathname.endsWith('AreaInfo')) throw new DOMException('fixture','TimeoutError');
    return page([title],2);
  }});
  const response = await f.call({...body,buildingDong:'A동',buildingIndex:0,unit:'501'});
  assert.equal(response.status,200);
  const result = await response.json();
  assert.equal(result.buildings.length,2);
  assert.equal(result.unitStatus,'timeout');
  assert.deepEqual(f.pages,[[true,1],[true,1],[true,2],[false,1],[false,1],[false,1],[false,1]]);
});

test('staged Edge requests charge one lookup, use POST cache RPC, and bind continuation to actor, parcel and unit', async () => {
  const nonce = '00000000-0000-4000-8000-000000000063';
  const kinds = [], calls = [];
  let cache = null, gate = 'allowed';
  const handler = createBuildingRegisterHandler({base:'https://db.example.invalid',anonKey:'fixture-anon',serviceKey:'fixture-role',governmentKey:key,
    memberAccess:true, async fetchImpl(url,options) {
      if (url.pathname === '/auth/v1/user') {
        if (options.headers.Authorization === 'Bearer invalid') return new Response(null,{status:401});
        return Response.json({id:options.headers.Authorization === 'Bearer changed' ? nonce : actor});
      }
      if (url.pathname.endsWith('/building_register_access')) {
        assert.equal(url.search,'');
        const {p_kind,p_ticket} = JSON.parse(options.body);
        kinds.push(p_kind);
        if (p_kind === 'continue') assert.equal(p_ticket,nonce);
        return Response.json({code:gate,role:'customer',...(p_kind === 'lookup' && gate === 'allowed' ? {ticket:nonce} : {})});
      }
      if (url.pathname.endsWith('/building_register_title_cache')) {
        assert.equal(options.method,'POST');
        assert.equal(url.search,'');
        const args = JSON.parse(options.body);
        assert.equal('unit' in args || 'ticket' in args || 'user_id' in args,false);
        if (args.p_buildings) {cache = args.p_buildings;return Response.json(null);}
        return Response.json(cache);
      }
      assert.equal(url.host,'apis.data.go.kr');
      const isTitle = url.pathname.endsWith('getBrTitleInfo');
      calls.push(isTitle ? 'title' : 'unit');
      return page(isTitle ? [{...title,strctCdNm:'철근콘크리트구조'}] : [unit]);
    }});
  const send = (data, auth = 'fixture') => handler(new Request('https://edge.example.invalid/building-register',{
    method:'POST',headers:{Authorization:`Bearer ${auth}`},body:JSON.stringify(data)
  })).then(async r => [r.status,await r.json()]);
  const start = {...body,unit:'9909',stage:'building'};
  assert.equal((await send(start,'invalid'))[0],401);
  gate = 'disabled';
  assert.equal((await send(start))[1].error,'disabled');
  gate = 'allowed';kinds.length = 0;
  const [status,building] = await send(start);
  assert.equal(status,200);
  assert.equal(building.buildings[0].structure,'철근콘크리트구조');
  const follow = {...start,stage:'unit',ticket:building.ticket};
  assert.equal((await send({...follow,lot:'1'}))[1].error,'expired');
  assert.equal((await send({...follow,unit:'9908'}))[1].error,'expired');
  assert.equal((await send(follow,'changed'))[1].error,'expired');
  assert.deepEqual((await send(follow))[1].units,[{area:31.25,floor:-1}]);
  assert.deepEqual(kinds,['lookup','upstream','continue','upstream']);
  assert.deepEqual(calls,['title','unit']);
  assert.equal((await send(start))[0],200);
  assert.deepEqual(calls,['title','unit']);
});
