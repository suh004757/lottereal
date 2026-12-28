import {CACHE_DAYS, normalizeTitles, normalizeUnit, parseLookup, parsePage, selectBuilding} from './policy.mjs';

const govBase = 'https://apis.data.go.kr/1613000/BldRgstHubService/';
const headers = {
  'Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
  'Cache-Control':'private, no-store, max-age=0, must-revalidate',
  'Pragma':'no-cache',
  'X-Content-Type-Options':'nosniff',
};
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), {
  status, headers:{...headers,'Content-Type':'application/json; charset=utf-8'},
});
const errors = {
  login:[401,'다시 로그인한 뒤 조회해 주세요.'],
  forbidden:[403,'관리자와 운영 중인 중개사무소만 조회할 수 있어요.'],
  disabled:[503,'손님 조회는 아직 열리지 않았어요.'],
  expired:[409,'이어 조회할 시간이 지났어요. 처음부터 다시 조회해 주세요.'],
  district:[400,'아직 송파구만 조회할 수 있어요'],
  input:[400,'동 이름과 지번을 확인해 주세요. 호수를 적었다면 호수도 확인해 주세요.'],
  user_limit:[429,'오늘 조회할 수 있는 횟수를 다 썼어요. 내일 다시 조회하거나 직접 적어 주세요.'],
  global_limit:[429,'오늘 건축물대장에서 읽을 수 있는 횟수를 다 썼어요. 직접 적거나 내일 다시 조회해 주세요.'],
  preparing:[503,'건축물대장 조회는 준비 중이에요. 지금은 직접 적어 주세요.'],
  unavailable:[503,'지금은 건축물대장을 읽지 못했어요. 잠시 뒤 다시 눌러 보거나 직접 적어 주세요.'],
  method:[405,'이 방법으로는 조회할 수 없어요.'],
};
const fail = (code, extra) => reply(errors[code][0],{error:code,message:errors[code][1],...extra});
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));

export function createBuildingRegisterHandler({base,anonKey,serviceKey,governmentKey,memberAccess = false,fetchImpl = fetch,sleep = wait,now = Date.now}) {
  if (!base || !anonKey || !serviceKey) throw new Error('Building register server configuration missing');
  const api = new URL(base);
  if (!['http:','https:'].includes(api.protocol) || api.username || api.password || api.search || api.hash) throw new Error('Invalid Supabase URL');
  let key = governmentKey?.trim();
  // The portal provides both a percent-encoded and a decoded form of the same key.
  try { if (key?.includes('%')) key = decodeURIComponent(key); } catch { key = ''; }
  const keyForms = key ? [...new Set([key,encodeURIComponent(key),new URLSearchParams({v:key}).toString().slice(2)])].map(v => v.toLowerCase()) : [];
  const safeText = value => {
    const text = typeof value === 'string' ? value.trim() : '';
    // Never store a reflected credential or URL even if the provider puts it in a title field.
    const lower = text.toLowerCase();
    return text && !keyForms.some(k => lower.includes(k)) && !/https?:|servicekey\s*=/i.test(text) ? text.slice(0,300) : null;
  };
  const privateHeaders = {apikey:serviceKey,Authorization:`Bearer ${serviceKey}`,'Content-Type':'application/json'};
  const internal = (path,options = {}) => fetchImpl(new URL(path,api),{redirect:'error',signal:AbortSignal.timeout(6000),...options});
  const bytes = new TextEncoder();
  const signingKey = memberAccess ? crypto.subtle.importKey('raw',bytes.encode(serviceKey),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']) : null;
  return async request => {
    if (request.method === 'OPTIONS') return reply(204);
    if (request.method !== 'POST') return fail('method');
    const started = now();
    const remaining = () => Math.max(0,50_000 - (now() - started));
    try {
      const token = request.headers.get('Authorization');
      if (!/^Bearer [^\s]+$/i.test(token ?? '')) return fail('login');
      const auth = await internal('/auth/v1/user',{headers:{apikey:anonKey,Authorization:token}});
      if (!auth.ok) return fail([400,401,403].includes(auth.status) ? 'login' : 'unavailable');
      const {id} = await auth.json();
      if (typeof id !== 'string' || !uuid.test(id)) return fail('login');
      if (new URL(request.url).search || Number(request.headers.get('content-length')) > 2048) return fail('input');
      const body = await request.text();
      if (body.length > 2048) return fail('input');
      let payload;
      try { payload = JSON.parse(body); } catch { return fail('input'); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('input');
      const {stage,ticket,...input} = payload;
      if ((stage !== undefined && (!memberAccess || !['building','unit'].includes(stage))) ||
          (ticket !== undefined && (stage === undefined || typeof ticket !== 'string')) ||
          (stage === 'unit' && (!ticket || !input.unit))) return fail('input');
      const query = parseLookup(input);
      if (query.error) return fail(query.error);
      if (!key) return fail('preparing');

      async function take(kind) {
        const res = await internal('/rest/v1/rpc/building_register_take_quota',{method:'POST',headers:privateHeaders,
          signal:AbortSignal.timeout(Math.min(6000,remaining())),
          body:JSON.stringify({p_user_id:id,p_kind:kind})});
        if (!res.ok) return 'unavailable';
        const code = await res.json();
        return ['allowed','user_limit','global_limit','forbidden'].includes(code) ? code : 'unavailable';
      }
      const {parcel,unit} = query;
      const rpc = (name,args) => internal(`/rest/v1/rpc/${name}`,{method:'POST',headers:privateHeaders,
        signal:AbortSignal.timeout(Math.min(6000,remaining())),body:JSON.stringify(args)});
      let role, issued;
      const ticketData = nonce => bytes.encode(JSON.stringify(['building-register/v1',id,nonce,parcel,unit]));
      async function access(kind,nonce) {
        const res = await rpc('building_register_access',{p_user_id:id,p_kind:kind,...(nonce ? {p_ticket:nonce} : {})});
        if (!res.ok) return 'unavailable';
        const data = await res.json();
        role = ['admin','office','customer'].includes(data?.role) ? data.role : undefined;
        if (uuid.test(data?.ticket ?? '') && kind === 'lookup') {
          const sig = await crypto.subtle.sign('HMAC',await signingKey,ticketData(data.ticket));
          issued = `${data.ticket}.${Array.from(new Uint8Array(sig),b => b.toString(16).padStart(2,'0')).join('')}`;
        }
        return ['allowed','user_limit','global_limit','forbidden','disabled','expired'].includes(data?.code) ? data.code : 'unavailable';
      }
      let nonce;
      if (ticket !== undefined) {
        const match = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(ticket);
        if (!match || !uuid.test(match[1]) || !await crypto.subtle.verify('HMAC',await signingKey,
          Uint8Array.from(match[2].match(/../g),hex => parseInt(hex,16)),ticketData(match[1]))) return fail('expired');
        nonce = match[1];
      }
      const allowed = memberAccess ? await access(nonce ? 'continue' : stage ? 'lookup' : 'legacy',nonce) : await take('lookup');
      if (allowed !== 'allowed') return fail(allowed);
      const continuation = stage ? {ticket:issued ?? ticket,role} : {};

      async function getRows(method) {
        const rows = [];
        for (let pageNo = 1; ; pageNo++) {
          const url = new URL(method,govBase);
          url.search = new URLSearchParams({serviceKey:key,sigunguCd:'11710',...parcel,numOfRows:'100',pageNo:String(pageNo),_type:'json'});
          let page;
          for (let attempt = 0; attempt <= 3; attempt++) {
            if (!remaining()) return {error:'timeout'};
            try {
              const quota = memberAccess ? await access('upstream') : await take('upstream');
              if (quota !== 'allowed') return {error:quota};
              if (!remaining()) return {error:'timeout'};
              const signal = AbortSignal.timeout(Math.min(method === 'getBrTitleInfo' ? 6500 : 15000, remaining()));
              const upstream = await fetchImpl(url,{headers:{Accept:'application/json'},redirect:'error',signal});
              if (upstream.status === 429) {
                void upstream.body?.cancel().catch(() => {});
                return {error:'limit'};
              }
              if (!upstream.ok) {
                void upstream.body?.cancel().catch(() => {});
                page = {error:'busy'};
              } else {
                try { page = parsePage(await upstream.json()); }
                catch (error) {page = {error:signal.aborted || error?.name === 'TimeoutError' ? 'timeout' : error instanceof SyntaxError ? 'format' : 'busy'};}
                if (!page.error && (rows.length + page.rows.length > page.count || (!page.rows.length && rows.length < page.count))) page = {error:'format'};
              }
            } catch (error) {
              page = {error:error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'busy'};
            }
            if (!page.error) break;
            if (attempt === 3 || page.error === 'limit') return page;
            const delay = 200 * (attempt + 1);
            if (remaining() <= delay) return {error:'timeout'};
            await sleep(delay);
          }
          rows.push(...page.rows);
          if (rows.length >= page.count) return {rows};
        }
      }

      const cacheKey = {bjdong_cd:parcel.bjdongCd,plat_gb_cd:parcel.platGbCd,bun:parcel.bun,ji:parcel.ji};
      const cache = new URL('/rest/v1/building_register_cache',api);
      for (const [field,value] of Object.entries(cacheKey)) cache.searchParams.set(field,`eq.${value}`);
      cache.searchParams.set('select','buildings');
      cache.searchParams.set('fetched_at',`gt.${new Date(started-CACHE_DAYS*86400000).toISOString()}`);
      const titleArgs = {p_dong:parcel.bjdongCd,p_land:parcel.platGbCd,p_bun:parcel.bun,p_ji:parcel.ji};
      const read = memberAccess ? await rpc('building_register_title_snapshot',titleArgs).catch(() => null) :
        await internal(cache,{headers:privateHeaders,signal:AbortSignal.timeout(Math.min(6000,remaining()))});
      if (!read?.ok) return fail('unavailable',continuation);
      const storedRows = await read.json();
      const cached = memberAccess ? storedRows == null ? [] : [storedRows] : storedRows;
      if (!Array.isArray(cached) || (cached.length && (!Array.isArray(cached[0].buildings) || (memberAccess &&
        (typeof cached[0].fetched_at !== 'string' || !Number.isFinite(Date.parse(cached[0].fetched_at))))))) return fail('unavailable',continuation);
      let buildings, buildingCheckedAt;
      if (cached.length) {
        buildings = cached[0].buildings;
        buildingCheckedAt = cached[0].fetched_at;
      } else {
        if (stage === 'unit') return fail('expired');
        const result = await getRows('getBrTitleInfo');
        if (result.error) return fail(Object.hasOwn(errors,result.error) ? result.error : 'unavailable',
          stage ? {...continuation,reason:result.error} : undefined);
        buildings = normalizeTitles(result.rows,safeText);
        buildingCheckedAt = new Date(now()).toISOString();
        if (memberAccess) {
          const written = await rpc('building_register_title_cache',{...titleArgs,p_buildings:buildings}).catch(() => null);
          if (written?.ok) {
            const saved = await written.json().catch(() => null);
            const savedAt = typeof saved === 'string' ? saved : saved?.fetched_at;
            if (typeof savedAt === 'string' && Number.isFinite(Date.parse(savedAt))) buildingCheckedAt = savedAt;
          }
        } else await internal('/rest/v1/building_register_cache',{method:'POST',signal:AbortSignal.timeout(Math.min(6000,remaining())),
          headers:{...privateHeaders,Prefer:'resolution=merge-duplicates,return=minimal'},
          body:JSON.stringify({...cacheKey,buildings,fetched_at:buildingCheckedAt})}).catch(() => {});
      }
      const selected = selectBuilding(buildings,query);
      let units = [];
      let unitStatus;
      if (unit && selected !== null && stage !== 'building') {
        const result = await getRows('getBrExposPubuseAreaInfo');
        if (result.error) unitStatus = result.error === 'global_limit' ? 'limit' :
          ['timeout','busy','format','limit'].includes(result.error) ? result.error : 'busy';
        else {
          units = normalizeUnit(result.rows,{...query,building:buildings[selected],buildings});
          if (!units.length) unitStatus = 'not_found';
        }
      }
      return reply(200,{buildings,selected,units,...(unitStatus ? {unitStatus} : {}),
        ...(stage ? {...continuation,buildingCheckedAt,
          ...(unit && selected !== null && units.length ? {unitCheckedAt:new Date(now()).toISOString()} : {})} : {})});
    } catch {
      // Do not log or forward upstream errors: they may contain the URL and service key.
      return fail('unavailable');
    }
  };
}
