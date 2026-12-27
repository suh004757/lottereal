import {APP_CONFIG} from '../../js/config/appConfig.js';

export const PRIVATE_TOKEN = /^[a-f0-9]{64}$/;

export function takeTokenFromFragment(locationObject = location, historyObject = history) {
  const value = locationObject.hash.slice(1);
  historyObject.replaceState(null,'',`${locationObject.pathname}${locationObject.search}`);
  return PRIVATE_TOKEN.test(value) ? value : null;
}

export async function callPublicRpc(name,body,fetcher = fetch) {
  if (!APP_CONFIG.SUPABASE_URL || !APP_CONFIG.SUPABASE_KEY) throw new Error('Public RPC unavailable');
  const endpoint = new URL(`/rest/v1/rpc/${name}`,APP_CONFIG.SUPABASE_URL);
  const response = await fetcher(endpoint,{
    method:'POST',
    referrerPolicy:'no-referrer',
    cache:'no-store',
    credentials:'omit',
    headers:{
      apikey:APP_CONFIG.SUPABASE_KEY,
      Authorization:`Bearer ${APP_CONFIG.SUPABASE_KEY}`,
      'Content-Type':'application/json',
      Accept:'application/json',
    },
    body:JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Public RPC unavailable');
  return response.json();
}
