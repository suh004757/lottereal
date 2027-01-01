import test from 'node:test';
import assert from 'node:assert/strict';
import {createTelegramHandler,webhookSecret} from '../supabase/functions/telegram-bot/handler.mjs';
import {parseAdminDeepLink} from '../public/js/adminDeepLinks.mjs';
import {telegramLink} from '../public/js/adminMessenger.mjs';

const ID = '00000000-0000-4000-8000-000000000001', CODE = 'a'.repeat(64);
function setup(results = {}, broken = false) {
  const calls = [], sent = [];
  const fetch = async (url,{body}) => {
    const data = JSON.parse(body);
    if (url.startsWith('https://api.telegram.org/')) {
      if (results.refuse) return new Response('{}',{status:403}); sent.push([url.split('/').at(-1),data]); return new Response('{}'); }
    if (broken) return new Response('secret detail',{status:500});
    const name = url.split('/').at(-1);
    if (name === 'messenger_key') return new Response(JSON.stringify(results.key ?? null));
    calls.push([name,data]);
    if (name === 'messenger_alerted') return new Response(null,{status:204});
    const value = name === 'messenger_alerts' ? results.alerts ?? [] : name === 'messenger_link' ? results.link ?? false : results[data.p_action] ?? null;
    return new Response(JSON.stringify(value));
  };
  const handle = createTelegramHandler({botToken:'fixture',base:'https://db.test',serviceKey:'fixture',fetch});
  const send = async (update,secret) => handle(new Request('https://x.test',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret ?? await webhookSecret('fixture')},body:JSON.stringify(update)}));
  return {calls,sent,send,open:() => handle(new Request('https://x.test')),wake:() => handle(new Request('https://x.test/?alert=1',{method:'POST',body:'{}'}))};
}
const chat = {id:7,type:'private'}, from = {id:7};
const text = value => ({message:{chat,from,text:value}});
const tap = data => ({callback_query:{id:'q',from,data,message:{chat}}});

test('nothing runs without the setup, the secret, a private chat and the chat owner',async () => {
  assert.equal((await createTelegramHandler({})(new Request('https://x.test',{method:'POST'}))).status,503);
  const s = setup();
  assert.equal((await s.send(text('today'),'wrong')).status,403);
  for (const update of [null,{},{message:{chat:{id:-5,type:'group'},from,text:'today'}},{callback_query:{id:'q',from:{id:9},data:'today',message:{chat}}},{message:{chat,from,photo:[]}}])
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
test('a key stored from the admin screen wins',async () => {
  const s = setup({key:'newer',today:{}});
  assert.equal((await s.send(text('today'))).status,403);
  assert.equal((await s.send(text('today'),await webhookSecret('newer'))).status,200); assert.equal(s.sent.length,1);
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
test('the connect link needs a real bot name and code',() => {
  assert.equal(telegramLink('',CODE),null); assert.equal(telegramLink('fixture_bot','x'),null);
  assert.equal(telegramLink('fixture_bot',CODE),`https://t.me/fixture_bot?start=${CODE}`);
});
