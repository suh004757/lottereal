import {APP_CONFIG} from './config/appConfig.js';
import {callPublicRpc} from '../jamsilsari/js/privateLink.mjs';

const CHOICE_KEY = 'lr_analytics_choice';
const CHANNELS = new Set(['google','naver','zigbang','kakao','price','site','other','direct']);
const FROM = new Map([['villa','price'],['apt','price'],['price','price'],['zigbang','zigbang'],
  ['google','google'],['naver','naver'],['kakao','kakao']]);
const PRICE = /^\/(?:apartments\/|villas\/|songpa-(?:apartment|villa)-prices\.html$)/;
const PLATFORM = /^\/jamsilsari\/(?:index\.html|listing\.html|complex\.html|building\.html|guide\.html|seek\.html|request\.html|visit\.html)?$/;
const LISTING = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const SOURCE_KEY = 'pf_site_source';

export function sourceOf(url, referrer, carried = null) {
  const hint = FROM.get(url.searchParams.get('from'));
  if (hint) return hint;
  if (!referrer) return 'direct';
  try {
    const ref = new URL(referrer);
    const host = ref.hostname;
    if (ref.origin === url.origin) {
      if (PRICE.test(ref.pathname)) return 'price';
      if (PLATFORM.test(ref.pathname) && CHANNELS.has(carried)) return carried;
      return 'site';
    }
    if (/(^|\.)google\.(?:com|co\.kr|kr)$/.test(host)) return 'google';
    if (/(^|\.)naver\.(?:com|me)$/.test(host)) return 'naver';
    if (/(^|\.)zigbang\.com$/.test(host)) return 'zigbang';
    if (/(^|\.)(?:kakao\.(?:com|me)|daum\.net)$/.test(host)) return 'kakao';
  } catch { /* Do not retain malformed or unknown referrers. */ }
  return 'other';
}

function canCount(win) {
  if ([win.doNotTrack,win.navigator.doNotTrack,win.navigator.msDoNotTrack].some(v => v === '1' || v === 'yes')) return false;
  const storage = win.localStorage;
  const adminKey = `sb-${new URL(APP_CONFIG.SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
  // Inspect keys, never session values.
  if (Object.keys(storage).includes(adminKey)) return false;
  const choice = storage.getItem(CHOICE_KEY);
  return !choice || choice === 'allowed';
}

const publicRpc = (name,body) => callPublicRpc(name,body,
  (url,options) => fetch(url,{...options,keepalive:true}));

export function reportCounter(win, slug, rpc = publicRpc) {
  const sent = new Set();
  return event => {
    try {
      if (!canCount(win)) return false;
      if (!sent.has(event)) {
        sent.add(event);
        // For report events only, the existing p_listing slot carries the public slug.
        void Promise.resolve(rpc('pf_count_event',{p_event:event,p_listing:slug,p_source:null})).catch(() => {});
      }
      return true;
    } catch { return false; }
  };
}

export function mountSiteCounts(win, doc, rpc = publicRpc) {
  try {
    const url = new URL(win.location.href);
    const price = PRICE.test(url.pathname);
    if (!(price || PLATFORM.test(url.pathname))) return;

    const configuredListing = url.pathname === '/jamsilsari/listing.html' ? url.searchParams.get('id') : null;
    const listing = LISTING.test(configuredListing ?? '') ? configuredListing : null;
    const sent = new Set();
    let source;
    function send(event, id = null) {
      try {
        if (!canCount(win)) return;
        if (source === undefined) {
          source = sourceOf(url,doc.referrer,win.sessionStorage.getItem(SOURCE_KEY));
          if (!price) win.sessionStorage.setItem(SOURCE_KEY,source);
        }
        const key = `${event}:${id ?? ''}`;
        if (sent.has(key)) return;
        sent.add(key);
        void Promise.resolve(rpc('pf_count_event',{p_event:event,p_listing:id,p_source:source})).catch(() => {});
      } catch { /* Analytics never interrupts the page or follows up a failed write. */ }
    }
    function pageEvents() {
      if (price) { send('price'); return; }
      send('visit');
      if (listing) send('listing',listing);
      if (url.pathname === '/jamsilsari/seek.html') send('seek_open');
      if (url.pathname === '/jamsilsari/request.html') send('owner_open');
    }
    pageEvents();
    doc.addEventListener('click', event => {
      if (event.target.closest?.('[data-notice-allow]')) win.setTimeout(pageEvents,0);
      if (event.target.closest?.('a[href^="tel:"]')) send('phone',listing);
    },true);
    win.addEventListener('pageshow', event => { if (event.persisted) { sent.clear(); pageEvents(); } });
  } catch { /* Storage restrictions and missing runtime config fail closed. */ }
}

if (typeof window !== 'undefined') {
  mountSiteCounts(window,document);
}
