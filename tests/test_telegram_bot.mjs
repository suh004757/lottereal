import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramHandler,webhookSecret} from '../supabase/functions/telegram-bot/handler.mjs';
import {parseAdminDeepLink} from '../public/js/adminDeepLinks.mjs';
import {telegramLink} from '../public/js/adminMessenger.mjs';

const ID = '00000000-0000-4000-8000-000000000001', CODE = 'a'.repeat(64);
function setup(results = {}, broken = false) {
  const calls = [], sent = [], stored = [];
  const fetch = async (url,{body,headers} = {}) => {
    if (url.endsWith('/getMe')) return new Response(JSON.stringify(results.badKey ? {ok:false} : {ok:true,result:{id:1}}));
    if (url.includes('/file/bot')) return new Response(results.file ?? new Uint8Array([0xff,0xd8,1]));
    if (url.includes('/storage/')) { stored.push(url.split('/admin-intake-images/')[1]); return new Response('{}',{status:results.storageDown ? 500 : 200}); }
    if (url.endsWith('/getFile')) return new Response(JSON.stringify({result:{file_path:results.filePath ?? 'photos/file_1.jpg'}}));
    const data = JSON.parse(body);
    if (url.endsWith('/pf_admin_messenger_key')) { calls.push(['store',headers.authorization]); return new Response('true',{status:results.notAdmin ? 403 : 200}); }
    if (url.startsWith('https://api.telegram.org/')) {
      if (results.refuse) return new Response('{}',{status:403}); sent.push([url.split('/').at(-1),data]); return new Response('{}'); }
    if (url.endsWith('/messenger_article')) { calls.push(['article',headers.authorization,data]);
      return new Response(JSON.stringify(data.p_sent_chat ? true : results.article ?? null),{status:results.notServer ? 403 : 200}); }
    if (broken) return new Response('secret detail',{status:500});
    const name = url.split('/').at(-1);
    if (name === 'messenger_key') return new Response(JSON.stringify(results.key ?? null));
    calls.push([name,data]);
    if (name === 'messenger_draft_add' || name === 'messenger_draft_finish') return new Response(JSON.stringify(results[name] ?? null));
    if (name === 'messenger_alerted' || name === 'messenger_draft_stored') return new Response(null,{status:204});
    const value = name === 'messenger_alerts' ? results.alerts ?? [] : name === 'messenger_link' ? results.link ?? false : results[data.p_action] ?? null;
    return new Response(JSON.stringify(value));
  };
  const handle = createTelegramHandler({botToken:'fixture',base:'https://db.test',serviceKey:'fixture',fetch});
  const send = async (update,secret) => handle(new Request('https://x.test',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret ?? await webhookSecret('fixture')},body:JSON.stringify(update)}));
  return {calls,sent,stored,send,open:() => handle(new Request('https://x.test')),replace:(key,login = 'Bearer fixture-login') => handle(new Request('https://x.test/?key=1',{method:'POST',headers:{authorization:login,apikey:'public'},body:JSON.stringify({key})})),article:(slug,login = 'Bearer server') => handle(new Request('https://x.test/?article=1',{method:'POST',headers:{authorization:login,apikey:'server'},body:JSON.stringify({slug})})),wake:() => handle(new Request('https://x.test/?alert=1',{method:'POST',body:'{}'}))};
}
const chat = {id:7,type:'private'}, from = {id:7};
const text = value => ({message:{chat,from,text:value}});
const tap = data => ({callback_query:{id:'q',from,data,message:{chat}}});

test('nothing runs without the setup, the secret, a private chat and the chat owner',async () => {
  assert.equal((await createTelegramHandler({})(new Request('https://x.test',{method:'POST'}))).status,503);
  const s = setup();
  assert.equal((await s.send(text('today'),'wrong')).status,403);
  for (const update of [null,{},{message:{chat:{id:-5,type:'group'},from,text:'today'}},{callback_query:{id:'q',from:{id:9},data:'today',message:{chat}}},{message:{chat,from,sticker:{}}}])
    assert.equal((await s.send(update)).status,200);
  assert.deepEqual([s.calls,s.sent],[[],[]]);
});
test('opening the address registers it once, always with the same target',async () => {
  const s = setup();
  for (let i = 0; i < 2; i++) assert.equal(await (await s.open()).text(),'ready');
  assert.deepEqual(s.sent,[['setWebhook',{url:'https://db.test/functions/v1/telegram-bot',secret_token:await webhookSecret('fixture'),allowed_updates:['message','callback_query'],max_connections:5}]]);
  assert.doesNotMatch(await webhookSecret('fixture'),/fixture/);
});
test('a one-time link connects, a used one explains what to do',async () => {
  const ok = setup({link:true,today:{inquiries:2,requests:1}});
  await ok.send(text(`/start ${CODE}`));
  assert.deepEqual(ok.calls[0],['messenger_link',{p_channel:'telegram',p_chat:'7',p_code:CODE}]);
  assert.match(ok.sent[1][1].text,/새 문의 2건\n집 내놓기 요청 1건/);
  const used = setup(); await used.send(text(`/start ${CODE}`));
  assert.match(used.sent[0][1].text,/다시 만들어/);
});
test('a wake-up sends counts to each waiting chat and reports what was really sent',async () => {
  const alerts = [{chat:'7',upto:12,counts:{site_inquiry:2,visit_request:1}}];
  const ok = setup({alerts}), refused = setup({alerts,refuse:true}), quiet = setup();
  for (const s of [ok,refused,quiet]) assert.equal(await (await s.wake()).text(),'ok');
  assert.match(ok.sent[0][1].text,/새 문의\(이어 쓴 글 포함\) 2건\n집 보기 요청 1건$/);
  assert.deepEqual([ok,refused].map(s => s.calls[1][1].p_sent),[true,false]);
  assert.deepEqual([quiet.sent.length,quiet.calls.length],[0,1]);
});
test('a published article goes to each waiting chat once, asked with the caller\'s own key',async () => {
  const slug = '2027-01-02-fixture-article', article = {slug,title:'제목',summary:'요약',chats:['7','8']};
  const s = setup({article});
  assert.deepEqual(await (await s.article(slug)).json(),{sent:2,waiting:2});
  assert.deepEqual(s.sent.map(([,m]) => [m.chat_id,m.text,m.reply_markup.inline_keyboard[0][0].url]),['7','8'].map(id => [id,'제목\n\n요약',`https://lottes.co.kr/reports/${slug}.html`]));
  assert.deepEqual(s.calls.map(call => [call[1],call[2].p_sent_chat]),[['Bearer server',undefined],['Bearer server','7'],['Bearer server','8']]);
  const refused = setup({article,refuse:true});
  assert.deepEqual(await (await refused.article(slug)).json(),{sent:0,waiting:2});
  assert.equal(refused.calls.length,1);
});
test('a stranger, a bad name or an unpublished article sends nothing',async () => {
  const slug = '2027-01-02-fixture-article';
  for (const [s,name,login,status] of [[setup({notServer:true,article:{chats:['7']}}),slug,'Bearer public',403],[setup(),slug,'',403],[setup(),'../admin','Bearer server',400],[setup(),slug,'Bearer server',404]]) {
    assert.equal((await s.article(name,login)).status,status);
    assert.deepEqual(s.sent,[]);
  }
});
test('a key stored from the admin screen wins',async () => {
  const s = setup({key:'newer',today:{}});
  assert.equal((await s.send(text('today'))).status,403);
  assert.equal((await s.send(text('today'),await webhookSecret('newer'))).status,200); assert.equal(s.sent.length,1);
});
test('an admin replaces the key only with one Telegram accepts for the same bot',async () => {
  const good = `1234567:${'k'.repeat(35)}`, old = `1234567:${'o'.repeat(35)}`;
  const ok = setup({key:old}); const reply = await ok.replace(good);
  assert.deepEqual([reply.status,await reply.json()],[200,{ok:true}]);
  assert.deepEqual(ok.calls,[['store','Bearer fixture-login']]);
  assert.equal(ok.sent[0][1].secret_token,await webhookSecret(good));
  for (const [options,key,login,status] of [[{key:old},'nonsense',undefined,400],[{key:old,badKey:true},good,undefined,400],[{key:old},`7654321:${'k'.repeat(35)}`,undefined,400],[{key:old},good,'',403],[{key:old,notAdmin:true},good,undefined,403]]) {
    const s = setup(options), refused = await s.replace(key,login);
    assert.equal(refused.status,status); assert.deepEqual(s.sent,[]); assert.doesNotMatch(await refused.text(),/kkkk|oooo/);
  }
});
test('a chat that is not linked gets no data',async () => {
  const s = setup(); await s.send(tap('inquiries'));
  assert.match(s.sent[0][1].text,/아직 연결되지 않았습니다/);
});
test('inquiries show the kind and listing only, and can be marked as seen',async () => {
  const s = setup({inquiries:{total:6,rows:[{id:ID,at:'2026-12-31T00:00:00Z',kind:'listing',title:'예시 빌라',phone:'01000000000'}]},seen:{changed:true}});
  await s.send(tap('inquiries'));
  const body = s.sent[0][1];
  assert.match(body.text,/1\. 매물 문의, 예시 빌라 .*\n외 5건/); assert.doesNotMatch(JSON.stringify(body),/010000/);
  assert.equal(parseAdminDeepLink(new URL(body.reply_markup.inline_keyboard[0][0].url).hash).id,ID);
  assert.equal(body.reply_markup.inline_keyboard[0][1].callback_data,`seen:${ID}`);
  await s.send(tap(`seen:${ID}`));
  assert.deepEqual(s.calls.at(-1)[1],{p_channel:'telegram',p_chat:'7',p_action:'seen',p_target:ID});
  assert.match(s.sent.at(-2)[1].text,/확인함으로 바꿨습니다/);
});
test('unknown words only show the menu, and a failure tells nothing about the server',async () => {
  const s = setup({today:{inquiries:0,requests:0}});
  for (const word of ['seen:1','drop','price']) await s.send(tap(word));
  assert.deepEqual([...new Set(s.calls.map(([,args]) => args.p_action))],['today']);
  const bad = setup({},true); assert.equal((await bad.send(text('today'))).status,200);
  assert.doesNotMatch(JSON.stringify(bad.sent),/secret detail/);
});
const photo = (extra = {}) => ({message:{chat,from,message_id:5,photo:[{file_id:'small',file_size:10},{file_id:'big',file_size:100}],...extra}});
const ITEM = {number:12,item:ID,draft:ID,fresh:true,lead:true,stored:false,photos:0,missed:1,texts:0};
test('a photo is kept in private under its own draft and the sender sees the number',async () => {
  const s = setup({messenger_draft_add:ITEM}); await s.send(photo({caption:'예시 설명',media_group_id:'9'}));
  assert.deepEqual(s.calls[0][1],{p_channel:'telegram',p_chat:'7',p_key:'t:7:5',p_kind:'photo',p_body:'예시 설명',p_album:'9',p_start:true});
  assert.deepEqual(s.stored,[`telegram/${ID}/${ID}.jpg`]);
  assert.deepEqual(s.calls[1],['messenger_draft_stored',{p_item:ID,p_path:`telegram/${ID}/${ID}.jpg`}]);
  assert.match(s.sent[0][1].text,/새 매물 12번/); assert.equal(s.sent[0][1].reply_markup.inline_keyboard[0][0].callback_data,'done:12');
  const rest = setup({messenger_draft_add:{...ITEM,fresh:false,lead:false}}); await rest.send(photo()); assert.equal(rest.sent.length,0);
});
test('a photo that could not be stored is said, never counted',async () => {
  for (const wrong of [{storageDown:true},{file:new Uint8Array([1,2,3])},{filePath:'../x'}]) {
    const s = setup({messenger_draft_add:ITEM,...wrong}); await s.send(photo());
    assert.match(s.sent[0][1].text,/저장하지 못했습니다/); assert.ok(!s.calls.some(([name]) => name === 'messenger_draft_stored'));
  }
  const s = setup({messenger_draft_finish:{number:12,photos:3,missed:1,texts:1}}); await s.send(tap('done:12'));
  assert.match(s.sent[0][1].text,/사진 3장, 글 1개를 저장했습니다\.\n사진 1장은 저장하지 못했습니다/); assert.match(s.sent[0][1].text,/손님에게는 보이지 않습니다/);
});
test('small talk still shows the menu and a stranger\'s photo goes nowhere',async () => {
  const s = setup({messenger_draft_add:{none:true},today:{inquiries:1,requests:0}}); await s.send(text('안녕'));
  assert.equal(s.calls[0][1].p_start,false); assert.match(s.sent[0][1].text,/오늘 할 일/);
  const stranger = setup(); await stranger.send(photo());
  assert.deepEqual(stranger.stored,[]); assert.match(stranger.sent[0][1].text,/아직 연결되지 않았습니다/);
  await stranger.send(tap('done:12')); assert.match(stranger.sent.at(-2)[1].text,/아직 연결되지 않았습니다/);
});
test('the connect link needs a real bot name and code',() => {
  assert.equal(telegramLink('',CODE),null); assert.equal(telegramLink('fixture_bot','x'),null);
  assert.equal(telegramLink('fixture_bot',CODE),`https://t.me/fixture_bot?start=${CODE}`);
});
