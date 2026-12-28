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
  district:[400,'아직 송파구만 조회할 수 있어요'],
  input:[400,'동 이름과 지번을 확인해 주세요. 호수를 적었다면 호수도 확인해 주세요.'],
  user_limit:[429,'오늘 조회할 수 있는 횟수를 다 썼어요. 내일 다시 조회하거나 직접 적어 주세요.'],
  global_limit:[429,'오늘 건축물대장에서 읽을 수 있는 횟수를 다 썼어요. 직접 적거나 내일 다시 조회해 주세요.'],
  preparing:[503,'건축물대장 조회는 준비 중이에요. 지금은 직접 적어 주세요.'],
  unavailable:[503,'지금은 건축물대장을 읽지 못했어요. 잠시 뒤 다시 눌러 보거나 직접 적어 주세요.'],
  method:[405,'이 방법으로는 조회할 수 없어요.'],
};
const fail = code => reply(errors[code][0],{error:code,message:errors[code][1]});
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));

export function createBuildingRegisterHandler({base,anonKey,serviceKey,governmentKey,fetchImpl = fetch,sleep = wait,now = Date.now}) {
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
  return async request => {
    if (request.method === 'OPTIONS') return reply(204);
    if (request.method !== 'POST') return fail('method');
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
      const query = parseLookup(payload);
      if (query.error) return fail(query.error);
      if (!key) return fail('preparing');

      async function take(kind) {
        const res = await internal('/rest/v1/rpc/building_register_take_quota',{method:'POST',headers:privateHeaders,
          body:JSON.stringify({p_user_id:id,p_kind:kind})});
        if (!res.ok) return 'unavailable';
        const code = await res.json();
        return ['allowed','user_limit','global_limit','forbidden'].includes(code) ? code : 'unavailable';
      }
      const allowed = await take('lookup');
      if (allowed !== 'allowed') return fail(allowed);

      const started = now();
      const {parcel,unit} = query;
      async function getRows(method) {
        const rows = [];
        for (let pageNo = 1; ; pageNo++) {
          const url = new URL(method,govBase);
          url.search = new URLSearchParams({serviceKey:key,sigunguCd:'11710',...parcel,numOfRows:'100',pageNo:String(pageNo),_type:'json'});
          let page;
          for (let attempt = 0; attempt <= 3; attempt++) {
            if (now() - started >= 50_000) return {error:'unavailable'};
            const quota = await take('upstream');
            if (quota !== 'allowed') return {error:quota};
            const upstream = await fetchImpl(url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(6500)});
            let json;
            try { json = await upstream.json(); }
            catch {
              if (attempt === 3) return {error:'unavailable'};
              await sleep(200 * (attempt + 1));
              continue;
            }
            page = upstream.ok ? parsePage(json) : null;
            break;
          }
          if (!page || (pageNo - 1) * 100 + page.rows.length !== Math.min(pageNo * 100,page.count)) return {error:'unavailable'};
          rows.push(...page.rows);
          if (rows.length >= page.count) return {rows};
        }
      }

      const cacheKey = {bjdong_cd:parcel.bjdongCd,plat_gb_cd:parcel.platGbCd,bun:parcel.bun,ji:parcel.ji};
      const cache = new URL('/rest/v1/building_register_cache',api);
      for (const [field,value] of Object.entries(cacheKey)) cache.searchParams.set(field,`eq.${value}`);
      cache.searchParams.set('select','buildings');
      cache.searchParams.set('fetched_at',`gt.${new Date(started-CACHE_DAYS*86400000).toISOString()}`);
      const read = await internal(cache,{headers:privateHeaders});
      if (!read.ok) return fail('unavailable');
      const cached = await read.json();
      if (!Array.isArray(cached) || (cached.length && !Array.isArray(cached[0].buildings))) return fail('unavailable');
      let buildings;
      if (cached.length) {
        buildings = cached[0].buildings;
      } else {
        const result = await getRows('getBrTitleInfo');
        if (result.error) return fail(result.error);
        buildings = normalizeTitles(result.rows,safeText);
        const stored = await internal('/rest/v1/building_register_cache',{method:'POST',
          headers:{...privateHeaders,Prefer:'resolution=merge-duplicates,return=minimal'},
          body:JSON.stringify({...cacheKey,buildings,fetched_at:new Date(now()).toISOString()})});
        if (!stored.ok) return fail('unavailable');
      }
      const selected = selectBuilding(buildings,query);
      let units = [];
      if (unit && selected !== null) {
        const result = await getRows('getBrExposPubuseAreaInfo');
        if (result.error) return fail(result.error);
        units = normalizeUnit(result.rows,{...query,building:buildings[selected],buildings});
      }
      return reply(200,{buildings,selected,units});
    } catch {
      // Do not log or forward upstream errors: they may contain the URL and service key.
      return fail('unavailable');
    }
  };
}
