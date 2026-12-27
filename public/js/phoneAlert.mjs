import { ALERT_CONFIG } from './alertConfig.mjs';
import { APP_CONFIG } from './config/appConfig.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;
const DEVICE_KEY = 'lr-phone-alert-device';

export function normalizePhoneCode(value) {
  return String(value || '').toUpperCase().replace(/[\s-]/g, '');
}

export function isCanonicalPhoneCode(value) {
  return CODE_RE.test(normalizePhoneCode(value));
}

export function platformState({ userAgent = '', standalone = false, permission = 'default', touchPoints = 0 } = {}) {
  if (/KAKAOTALK|Instagram|FBAN|FBAV|NAVER|\bwv\b|Line\/|Snapchat|TikTok/i.test(userAgent)) return 'external';
  // iPadOS Safari introduces itself as a Mac.
  const ios = /iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
  if (ios && !standalone) return 'ios-install';
  if (permission === 'denied') return 'denied';
  return 'ready';
}

function base64UrlToBytes(value) {
  const padded = `${value}${'='.repeat((4 - value.length % 4) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

function subscriptionCredential(subscription) {
  const json = subscription.toJSON();
  return {
    endpoint: String(subscription.endpoint || ''),
    p256dh: String(json.keys?.p256dh || ''),
    auth: String(json.keys?.auth || ''),
  };
}

async function rpc(name, params) {
  const response = await fetch(`${APP_CONFIG.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: APP_CONFIG.SUPABASE_KEY,
      Authorization: `Bearer ${APP_CONFIG.SUPABASE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params || {}),
  });
  if (!response.ok) throw new Error('request failed');
  return response.json();
}

function defaultApi() {
  return {
    register: (credential, subscription) => {
      const keys = subscriptionCredential(subscription);
      return rpc('pf_phone_register', { p_credential: credential, p_endpoint: keys.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
    },
    device: (deviceToken, action) => rpc('pf_phone_device', { p_device_token: deviceToken, p_action: action }),
  };
}

export function mountPhoneAlert(root = document, options = {}) {
  const host = root.body || root.documentElement;
  const config = options.config || ALERT_CONFIG;
  const api = options.api || defaultApi();
  const environment = options.environment || {};
  const entry = options.entry || window.takePhoneAlertEntry?.() || {};
  const storage = options.storage || localStorage;
  const notification = environment.notification || globalThis.Notification;
  const serviceWorker = environment.serviceWorker || navigator.serviceWorker;
  const userAgent = environment.userAgent ?? navigator.userAgent;
  const standalone = environment.standalone ?? (matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
  const currentLocation = environment.location || location;
  let credential = TOKEN_RE.test(entry.credential || '') ? entry.credential : '';
  const entryCode = normalizePhoneCode(entry.code);
  let busy = false;

  const controls = [...root.querySelectorAll('button')];
  const message = root.querySelector('[data-message]');
  const codeField = root.querySelector('[data-code-field]');
  const codeInput = root.querySelector('[data-code-input]');
  const manualCode = root.querySelector('[data-manual-code]');

  function setMessage(value) { message.textContent = value; }
  function setBusy(value) { busy = value; controls.forEach(control => { control.disabled = value; }); }
  function view(name) {
    root.querySelectorAll('[data-view]').forEach(panel => { panel.hidden = panel.dataset.view !== name; });
    host.dataset.state = name;
    root.querySelector(`[data-view="${name}"]`)?.focus?.();
  }
  function readDevice() {
    try { return storage.getItem(DEVICE_KEY) || ''; } catch { return ''; }
  }
  function saveDevice(value) {
    try { storage.setItem(DEVICE_KEY, value); } catch { /* Status still works for this visit. */ }
  }
  function forgetDevice() {
    try { storage.removeItem(DEVICE_KEY); } catch { /* Nothing else to clear. */ }
  }

  async function showInitial() {
    if (!config.VAPID_PUBLIC_KEY) return view('unavailable');
    const state = platformState({
      userAgent, standalone, permission: notification?.permission || 'default',
      touchPoints: environment.touchPoints ?? navigator.maxTouchPoints,
    });
    const deviceToken = state === 'ready' ? readDevice() : '';
    if (deviceToken) {
      try {
        const state = await api.device(deviceToken, 'status');
        if (state?.active === true) return view('active');
        forgetDevice();
      } catch { setMessage('연결 상태를 확인하지 못했습니다. 다시 연결해 주세요.'); }
    }
    if (state === 'ios-install') {
      manualCode.textContent = CODE_RE.test(entryCode) ? entryCode : '관리자에게 요청';
      return view(state);
    }
    if (state === 'ready' && !credential) codeField.hidden = false;
    view(state);
  }

  async function enable() {
    if (busy) return;
    const suppliedCode = normalizePhoneCode(codeInput.value);
    const chosenCredential = credential || suppliedCode;
    if (!credential && !CODE_RE.test(suppliedCode)) {
      setMessage('영문 대문자와 숫자로 된 연결 번호 12자리를 확인해 주세요.');
      codeInput.focus();
      return;
    }
    if (!notification || !serviceWorker || !('PushManager' in globalThis)) {
      setMessage('이 브라우저에서는 폰 알림을 쓸 수 없습니다. 아이폰은 iOS 16.4 이상이어야 합니다.');
      return;
    }
    setBusy(true); setMessage('');
    try {
      const permission = notification.permission === 'granted' ? 'granted' : await notification.requestPermission();
      if (permission !== 'granted') { view('denied'); return; }
      view('working');
      const registration = await serviceWorker.register('/admin/phone-alert-sw.js', { scope: '/admin/phone-alert.html' });
      const ready = await serviceWorker.ready;
      if (ready.scope !== registration.scope) throw new Error('unexpected phone scope');
      const subscription = await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(config.VAPID_PUBLIC_KEY) });
      const result = await api.register(chosenCredential, subscription);
      const deviceToken = typeof result === 'string' ? result : result?.device_token;
      if (!deviceToken) { credential = ''; view('invalid'); return; }
      saveDevice(deviceToken);
      credential = '';
      setMessage('시험 알림을 요청했습니다. 1~2분 기다려 주세요.');
      view('active');
    } catch {
      // The one-use link is still good when the phone or network failed.
      view('ready');
      setMessage('연결하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.');
    } finally { setBusy(false); }
  }

  root.querySelector('[data-enable]')?.addEventListener('click', enable);
  root.querySelector('[data-retry]')?.addEventListener('click', showInitial);
  root.querySelector('[data-copy-page]')?.addEventListener('click', async () => {
    const fragment = new URLSearchParams();
    if (credential) fragment.set('token', credential);
    if (CODE_RE.test(entryCode)) fragment.set('code', entryCode);
    const shareUrl = `${currentLocation.origin}${currentLocation.pathname}${fragment.size ? `#${fragment}` : ''}`;
    try { await navigator.clipboard.writeText(shareUrl); setMessage('주소를 복사했습니다.'); }
    catch { setMessage('주소를 복사하지 못했습니다. 브라우저 메뉴에서 주소를 복사해 주세요.'); }
  });
  root.querySelector('[data-copy-code]')?.addEventListener('click', async () => {
    if (!CODE_RE.test(entryCode)) return setMessage('관리자에게 새 연결 번호를 요청해 주세요.');
    try { await navigator.clipboard.writeText(entryCode); setMessage('연결 번호를 복사했습니다.'); }
    catch { setMessage('연결 번호를 길게 눌러 직접 복사해 주세요.'); }
  });
  root.querySelector('[data-test]')?.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const result = await api.device(readDevice(), 'test');
      if (result?.active !== true) {
        forgetDevice(); credential = ''; codeField.hidden = false; view('ready');
        return setMessage('이 폰의 알림이 꺼져 있습니다. 관리자에게 새 링크를 받아 주세요.');
      }
      if (result.queued !== true) return setMessage('조금 전에 요청했습니다. 1~2분 기다린 뒤 다시 눌러 주세요.');
      setMessage('시험 알림을 요청했습니다. 1~2분 기다려 주세요.');
    } catch { setMessage('시험 알림을 요청하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  });
  root.querySelector('[data-disable]')?.addEventListener('click', async () => {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      const result = await api.device(readDevice(), 'disable');
      if (result?.active !== false) throw new Error('not disabled');
      forgetDevice();
      view('ready');
      codeField.hidden = false;
    } catch { setMessage('알림을 끄지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  });

  showInitial();
  return { showInitial, enable };
}

if (typeof document !== 'undefined') mountPhoneAlert(document);
