import {CONSENT_VERSION,ENABLE_EMAIL_SIGN_IN,ENABLE_KAKAO_SIGN_IN,ENABLE_SIGN_IN} from './config.mjs';
import {isListingId} from './platformListings.mjs';
const fallback = '/jamsilsari/me.html';
export function safeReturn(value) {
  if (typeof value !== 'string' || !value.startsWith('/jamsilsari/') || /[\\\u0000-\u0020]/.test(value)) return fallback;
  if (['/jamsilsari/invite.html','/jamsilsari/dashboard.html'].includes(value)) return value;
  const [path, query] = value.split('?');
  if (path === '/jamsilsari/listing.html') {
    const id = new URLSearchParams(query).get('id');
    return isListingId(id) ? `${path}?id=${id}` : fallback;
  }
  return ['/jamsilsari/','/jamsilsari/index.html','/jamsilsari/request.html','/jamsilsari/seek.html','/jamsilsari/office.html','/jamsilsari/building.html',fallback].includes(path) ? path : fallback;
}
export async function syncFavorites(local, read, add) {
  const saved = new Set(await read()), pending = [];
  for (const id of new Set(local)) {
    if (saved.has(id) || await add(id)) saved.add(id);
    else pending.push(id);
  }
  return {saved:[...saved],pending};
}
const signInOnly = () => { if (!ENABLE_SIGN_IN) throw new Error('Sign-in disabled'); };
// Someone changing accounts must be asked which one; providers otherwise reuse the last.
export function startGoogle(client, target, choose = false) {
  signInOnly();
  return client.auth.signInWithOAuth({provider:'google', options:{redirectTo:callback(target),...(choose ? {queryParams:{prompt:'select_account'}} : {})}});
}
export function startKakao(client, target, choose = false) {
  signInOnly();
  if (!ENABLE_KAKAO_SIGN_IN) throw new Error('Kakao sign-in disabled');
  // `scopes` adds to the provider defaults; the authorize `scope` replaces them.
  return client.auth.signInWithOAuth({provider:'kakao', options:{redirectTo:callback(target),queryParams:{scope:'account_email',...(choose ? {prompt:'select_account'} : {})}}});
}
export function sendMagicLink(client, email, target) {
  signInOnly();
  if (!ENABLE_EMAIL_SIGN_IN) throw new Error('Email sign-in disabled');
  return client.auth.signInWithOtp({email, options:{emailRedirectTo:callback(target),shouldCreateUser:true}});
}
// Consent is given before the provider opens and recorded once the account comes back.
const consentKey = 'jamsilsari.consent';
export function rememberConsent(storage, now = Date.now()) {
  storage.setItem(consentKey,JSON.stringify({version:CONSENT_VERSION,at:now}));
}
export function takeConsent(storage, now = Date.now()) {
  try {
    const saved = JSON.parse(storage.getItem(consentKey));
    return saved?.version === CONSENT_VERSION && saved.at <= now && now - saved.at < 30 * 60 * 1000;
  } catch {return false;}
  finally {try {storage.removeItem(consentKey);} catch { /* Blocked storage holds nothing to clear. */ }}
}
function callback(target) {
  const url = new URL('/jamsilsari/login.html', location.origin);
  url.searchParams.set('return',safeReturn(target));
  return url.href;
}
export function oauthIssue(url) {
  const query = url.searchParams, fragment = new URLSearchParams(url.hash.slice(1));
  if (query.get('error') === 'access_denied' || fragment.get('error') === 'access_denied') return 'cancelled';
  return ['error','error_code','error_description'].some(key => query.has(key) || fragment.has(key)) ? 'failed' : null;
}
