// Telegram -> our database. Only our linked admins, only in a private chat, and never a customer's name, phone number or words.
// Photos and words an admin sends become a private listing draft; only a person posts it, in the admin screen.
const MAX_PHOTO = 8 * 1024 * 1024;
const ADMIN = 'https://lottes.co.kr/admin/dashboard.html';
const KIND = {callback:'전화 요청',listing:'매물 문의',consultation:'상담 요청'};
const EVENT = {site_inquiry:'새 문의(이어 쓴 글 포함)',listing_request:'집 내놓기 요청',seek_request:'집 구하기 요청',visit_request:'집 보기 요청',office_join_request:'사무소 이용 신청',member_withdrawal:'회원 탈퇴 요청'};
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const when = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(value));
const button = (text,callback_data) => ({text,callback_data});
const MENU = [[button('오늘 할 일','today'),button('새 문의 보기','inquiries')],[button('새 매물 보내기','draft')],[{text:'관리자 화면 열기',url:`${ADMIN}#dashboard`}]];

// The address secret comes from the bot key, so the owner has one value to store, not two.
export async function webhookSecret(botToken) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`lottereal-webhook:${botToken}`));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
}
async function same(a,b) {
  const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  const [x,y] = await Promise.all([digest(a),digest(b)]);
  return x.reduce((diff,byte,i) => diff | (byte ^ y[i]),0) === 0;
}

export function todayMessage(data) {
  const lines = [['새 문의',data.inquiries],['집 내놓기 요청',data.requests]].map(([name,count]) => `${name} ${Number(count) || 0}건`);
  return {text:`오늘 할 일입니다.\n${lines.join('\n')}`,keyboard:MENU};
}
export function alertMessage(counts) {
  const lines = Object.entries(EVENT).filter(([kind]) => Number(counts?.[kind]) > 0).map(([kind,name]) => `${name} ${Number(counts[kind])}건`);
  return {text:`새로 들어왔습니다.\n${lines.join('\n') || '관리자 화면에서 확인해 주세요.'}`,keyboard:MENU};
}
export function inquiryMessage(data) {
  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (!rows.length) return {text:'읽지 않은 문의가 없습니다.',keyboard:MENU};
  const lines = rows.map((row,i) => `${i + 1}. ${KIND[row.kind] ?? '문의'}${row.title ? `, ${row.title}` : ''} (${when(row.at)})`);
  const more = Number(data.total) - rows.length;
  return {text:`읽지 않은 문의 ${data.total}건입니다.\n${lines.join('\n')}${more > 0 ? `\n외 ${more}건` : ''}\n이름과 연락처는 관리자 화면에만 있습니다.`,
    keyboard:[...rows.flatMap((row,i) => UUID.test(row.id) ? [[{text:`${i + 1}번 열기`,url:`${ADMIN}#site-inquiries/${row.id}`},button(`${i + 1}번 확인함`,`seen:${row.id}`)]] : []),...MENU]};
}

const draftButtons = number => [[button('접수 끝',`done:${number}`),button('취소',`drop:${number}`)]];
export function finishMessage(data) {
  const missed = Number(data.missed) > 0 ? `\n사진 ${data.missed}장은 저장하지 못했습니다. 그 사진만 다시 보내 주세요.` : '';
  return {text:`매물 ${data.number}번을 접수했습니다.\n사진 ${data.photos}장, 글 ${data.texts}개를 저장했습니다.${missed}\n관리자 화면의 "올리기 전"에서 확인하고 올리면 됩니다. 아직 손님에게는 보이지 않습니다.`,
    keyboard:[[{text:'확인하고 올리기',url:`${ADMIN}#imported-listings`}],...MENU]};
}

export function createTelegramHandler({botToken:envToken,base,serviceKey,fetch:call = globalThis.fetch}) {
  const post = (url,headers,body) => call(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const rpc = async (name,args) => {
    const response = await post(`${base}/rest/v1/rpc/${name}`,{apikey:serviceKey,authorization:`Bearer ${serviceKey}`},args);
    if (!response.ok) throw new Error('database');
    return response.status === 204 ? null : response.json();
  };
  // A key stored from the admin screen wins over the one in the server settings.
  let botToken = null, readAt = -Infinity;
  async function loadKey() {
    if (Date.now() - readAt < 60000 && botToken) return;
    botToken = await rpc('messenger_key',{}).catch(() => null) || envToken; readAt = Date.now();
  }
  const telegram = async (method,body) => {
    const response = await post(`https://api.telegram.org/bot${botToken}/${method}`,{},body);
    if (!response.ok) throw new Error('telegram');
  };
  const say = (chat,{text,keyboard}) => telegram('sendMessage',{chat_id:chat,text,...(keyboard ? {reply_markup:{inline_keyboard:keyboard}} : {})});

  async function savePhoto(photo,item) {
    const size = photo.filter(entry => !(entry.file_size > MAX_PHOTO)).at(-1);
    if (!size) return false;
    const found = await (await post(`https://api.telegram.org/bot${botToken}/getFile`,{},{file_id:size.file_id})).json();
    if (!/^[\w./-]+$/.test(found?.result?.file_path ?? '') || found.result.file_path.includes('..')) return false;
    const file = await call(`https://api.telegram.org/file/bot${botToken}/${found.result.file_path}`,{signal:AbortSignal.timeout(20000)});
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!file.ok || bytes.length > MAX_PHOTO || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
    const path = `telegram/${item.draft}/${item.item}.jpg`;
    const stored = await call(`${base}/storage/v1/object/admin-intake-images/${path}`,{method:'POST',body:bytes,signal:AbortSignal.timeout(20000),
      headers:{apikey:serviceKey,authorization:`Bearer ${serviceKey}`,'content-type':'image/jpeg','x-upsert':'true'}});
    if (!stored.ok) return false;
    await rpc('messenger_draft_stored',{p_item:item.item,p_path:path});
    return true;
  }
  // Returns false when the message is small talk and no listing is being sent.
  async function collect(chat,message) {
    const photo = Array.isArray(message.photo) && message.photo.length ? message.photo : null;
    const words = String((photo ? message.caption : message.text) ?? '').trim().slice(0,4000);
    const result = await rpc('messenger_draft_add',{p_channel:'telegram',p_chat:chat,p_key:`t:${chat}:${message.message_id}`,p_kind:photo ? 'photo' : 'text',
      p_body:words || null,p_album:message.media_group_id ? String(message.media_group_id) : null,p_start:Boolean(photo) || words.length >= 15});
    if (!result || result.none) return false;
    if (result.full) { await say(chat,{text:'한 번에 담을 수 있는 만큼 찼습니다. 접수 끝을 누르고 새로 보내 주세요.'}); return true; }
    const saved = !photo || result.stored || await savePhoto(photo,result).catch(() => false);
    if (!saved) await say(chat,{text:`매물 ${result.number}번에 사진 1장을 저장하지 못했습니다. 그 사진만 다시 보내 주세요.`});
    // An album arrives as many messages; only the first one is answered.
    else if (result.fresh) await say(chat,{text:`새 매물 ${result.number}번으로 담고 있습니다.\n사진과 설명을 이어서 보내고, 다 보냈으면 접수 끝을 눌러 주세요.\n집주인 이름과 전화번호는 보내지 마세요.`,keyboard:draftButtons(result.number)});
    else if (result.lead && !result.again) await say(chat,{text:`매물 ${result.number}번에 담았습니다.`,keyboard:draftButtons(result.number)});
    return true;
  }

  async function answer(chat,action,message = null) {
    const act = (name,target = null) => rpc('messenger_act',{p_channel:'telegram',p_chat:chat,p_action:name,p_target:target});
    const start = /^\/start ([0-9a-f]{64})$/.exec(action);
    if (start) {
      const linked = await rpc('messenger_link',{p_channel:'telegram',p_chat:chat,p_code:start[1]});
      if (!linked) return say(chat,{text:'연결 링크가 만료됐거나 이미 쓴 링크입니다. 관리자 화면에서 다시 만들어 주세요.'});
      await say(chat,{text:'연결했습니다. 아래 단추로 확인하세요. 끊으려면 /stop 을 보내면 됩니다.'});
      return say(chat,todayMessage(await act('today')));
    }
    if (action === '/stop') {
      const stopped = await act('stop');
      return say(chat,{text:stopped === null ? '연결된 계정이 없습니다.' : '연결을 끊었습니다.'});
    }
    const close = /^(done|drop):(\d{1,9})$/.exec(action);
    if (close || action === 'draft') {
      const result = await rpc('messenger_draft_finish',{p_channel:'telegram',p_chat:chat,p_number:close ? Number(close[2]) : null,p_drop:close?.[1] === 'drop'});
      if (result !== null) {
        if (action === 'draft') return say(chat,{text:'집 사진과 설명을 이 대화방에 그대로 보내 주세요. 카톡으로 받은 글을 붙여 넣어도 됩니다.\n주소, 거래 종류, 가격, 면적, 층이 있으면 나중에 칸이 저절로 채워집니다.'});
        if (result.none) return say(chat,{text:`매물 ${close[2]}번은 이미 처리했습니다.`,keyboard:MENU});
        return say(chat,close[1] === 'drop' ? {text:`매물 ${result.number}번을 취소했습니다.`,keyboard:MENU} : finishMessage(result));
      }
    }
    if (message && !action.startsWith('/') && await collect(chat,message)) return;
    const seen = action.startsWith('seen:') && UUID.test(action.slice(5)) ? action.slice(5) : null;
    const result = await act(seen ? 'seen' : action === 'inquiries' ? 'inquiries' : 'today',seen);
    if (result === null) return say(chat,{text:'아직 연결되지 않았습니다. 관리자 화면의 "알림 받는 사람"에서 텔레그램 연결을 눌러 주세요.'});
    if (seen) return say(chat,{text:result.changed ? '확인함으로 바꿨습니다. 연락까지 한 것으로 표시되지는 않습니다.' : '이미 확인한 문의입니다.',keyboard:MENU});
    return say(chat,action === 'inquiries' ? inquiryMessage(result) : todayMessage(result));
  }

  // Opened by the database when something new arrives. It carries nothing and says nothing back, so a stranger opening it changes nothing.
  async function alert() {
    for (const {chat,upto,counts} of await rpc('messenger_alerts',{p_channel:'telegram'})) {
      const sent = await say(chat,alertMessage(counts)).then(() => true,() => false);
      await rpc('messenger_alerted',{p_channel:'telegram',p_chat:chat,p_upto:upto,p_sent:sent});
    }
  }

  // Sends a published article to the linked admins. The caller's own key must be allowed by the database, so only our server can ask.
  async function article(request) {
    const login = request.headers.get('authorization') ?? '', apikey = request.headers.get('apikey') ?? '';
    const slug = await request.json().then(body => String(body?.slug ?? ''),() => '');
    if (!/^Bearer \S+$/.test(login) || !apikey) return json(403,{error:'login'});
    if (!/^[a-z0-9-]{10,120}$/.test(slug)) return json(400,{error:'slug'});
    const ask = args => post(`${base}/rest/v1/rpc/messenger_article`,{apikey,authorization:login},{p_channel:'telegram',p_slug:slug,...args});
    const found = await ask({});
    if (!found.ok) return json(403,{error:'refused'});
    const data = await found.json();
    if (!data) return json(404,{error:'not published'});
    let sent = 0;
    for (const chat of data.chats) {
      if (!await say(chat,{text:`${data.title}\n\n${data.summary}`,keyboard:[[{text:'글 읽기',url:`https://lottes.co.kr/reports/${data.slug}.html`}]]}).then(() => true,() => false)) continue;
      sent += 1;
      await ask({p_sent_chat:chat});
    }
    return json(200,{sent,waiting:data.chats.length});
  }

  let registered = false;
  // Tells Telegram where to send messages. It always sets the same address, so opening it again changes nothing.
  async function register() {
    if (!registered) {
      await telegram('setWebhook',{url:`${base}/functions/v1/telegram-bot`,secret_token:await webhookSecret(botToken),allowed_updates:['message','callback_query'],max_connections:5});
      registered = true;
    }
    return new Response('ready',{headers:open});
  }

  const open = {'access-control-allow-origin':'https://lottes.co.kr'};
  const json = (status,body) => new Response(JSON.stringify(body),{status,headers:{...open,'content-type':'application/json'}});
  // An admin replaces the key. Telegram must accept it, it must be this same bot, and the database checks the admin before storing it.
  async function replaceKey(request) {
    const login = request.headers.get('authorization') ?? '', apikey = request.headers.get('apikey') ?? '';
    const key = await request.json().then(body => String(body?.key ?? '').trim(),() => '');
    if (!/^Bearer \S+$/.test(login) || !apikey) return json(403,{error:'login'});
    if (!/^\d{6,14}:[\w-]{30,60}$/.test(key)) return json(400,{error:'shape'});
    const who = async value => (await (await call(`https://api.telegram.org/bot${value}/getMe`,{signal:AbortSignal.timeout(8000)})).json())?.result?.id;
    const id = await who(key).catch(() => null);
    if (!id) return json(400,{error:'refused'});
    if (botToken && key.split(':')[0] !== botToken.split(':')[0]) return json(400,{error:'other_bot'});
    const stored = await post(`${base}/rest/v1/rpc/pf_admin_messenger_key`,{apikey,authorization:login},{p_key:key});
    if (!stored.ok) return json(stored.status === 401 || stored.status === 403 ? 403 : 502,{error:'store'});
    botToken = key; readAt = Date.now(); registered = false;
    await register();
    return json(200,{ok:true});
  }
  return async request => {
    if (base && serviceKey) await loadKey();
    const keyCall = new URL(request.url).searchParams.has('key');
    if (keyCall && request.method === 'OPTIONS') return new Response(null,{status:204,headers:{...open,'access-control-allow-methods':'POST','access-control-allow-headers':'authorization,apikey,content-type'}});
    if (keyCall && request.method === 'POST' && base && serviceKey) return replaceKey(request).catch(() => json(502,{error:'server'}));
    if (!botToken || !base || !serviceKey) return new Response('not configured',{status:503,headers:open});
    if (request.method === 'GET') return register().catch(() => new Response('telegram refused',{status:502,headers:open}));
    if (request.method === 'POST' && new URL(request.url).searchParams.has('alert')) {
      await alert().catch(() => console.error('telegram alert failed'));
      return new Response('ok');
    }
    if (request.method === 'POST' && new URL(request.url).searchParams.has('article')) return article(request).catch(() => json(502,{error:'server'}));
    if (request.method !== 'POST' || !await same(request.headers.get('x-telegram-bot-api-secret-token') ?? '',await webhookSecret(botToken))) return new Response('forbidden',{status:403});
    const body = await request.text();
    if (body.length > 20000) return new Response('ok');
    let update;
    try { update = JSON.parse(body); } catch { return new Response('ok'); }
    const tap = update?.callback_query, message = tap?.message ?? update?.message, chat = message?.chat;
    const photo = !tap && Array.isArray(message?.photo) && message.photo.length > 0;
    const action = tap ? tap.data : photo ? '' : message?.text;
    // Groups are ignored, and so is a tap by anyone but the person the chat belongs to.
    if (chat?.type !== 'private' || !Number.isSafeInteger(chat.id) || (tap ?? message).from?.id !== chat.id || typeof action !== 'string') return new Response('ok');
    try {
      await answer(String(chat.id),action.trim(),tap ? null : message);
      if (tap?.id) await telegram('answerCallbackQuery',{callback_query_id:tap.id});
    } catch {
      // No details: an error text could hold the bot address, which contains its key.
      console.error('telegram bot request failed');
      await say(String(chat.id),{text:'지금은 불러오지 못했습니다. 관리자 화면에서 확인해 주세요.'}).catch(() => {});
    }
    return new Response('ok');
  };
}
