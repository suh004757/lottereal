import { ALERT_CONFIG } from './alertConfig.mjs';
import { APP_CONFIG } from './config/appConfig.js';

const INVITE_RE = /^[0-9a-f]{64}$/;
const STORE_PREFIX = 'lr-alert-connect:';

function randomState() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}


async function submitCode(invite, code) {
  const response = await fetch(`${APP_CONFIG.SUPABASE_URL}/rest/v1/rpc/alert_submit`, {
    method: 'POST',
    headers: {
      apikey: APP_CONFIG.SUPABASE_KEY,
      Authorization: `Bearer ${APP_CONFIG.SUPABASE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_invite: invite, p_code: code }),
  });
  if (!response.ok) return false;
  return (await response.json()) === true;
}

function readBoundInvite(state) {
  if (!/^[0-9a-f]{48}$/.test(state)) return '';
  try {
    const raw = sessionStorage.getItem(`${STORE_PREFIX}${state}`);
    sessionStorage.removeItem(`${STORE_PREFIX}${state}`);
    const stored = JSON.parse(raw || 'null');
    return INVITE_RE.test(stored?.invite || '') ? stored.invite : '';
  } catch {
    return '';
  }
}

function setView(root, view) {
  for (const panel of root.querySelectorAll('[data-view]')) panel.hidden = panel.dataset.view !== view;
  root.dataset.state = view;
  root.querySelector(`[data-view="${view}"]`)?.focus?.();
}

export function mountAlertConnect(root = document, options = {}) {
  const config = options.config || ALERT_CONFIG;
  const submit = options.submit || submitCode;
  const entry = options.entry || window.takeAlertConnectEntry?.() || {};
  const start = root.querySelector('[data-connect-start]');
  let invite = INVITE_RE.test(entry.invite || '') ? entry.invite : '';

  const invalid = () => setView(root.body || root.documentElement, 'invalid');
  if (entry.error) {
    if (!readBoundInvite(entry.state)) return invalid();
    setView(root.body || root.documentElement, 'cancelled');
    return;
  }
  if (entry.code || entry.state) {
    invite = readBoundInvite(entry.state);
    if (!entry.code || !invite) return invalid();
    setView(root.body || root.documentElement, 'working');
    submit(invite, entry.code).then(ok => setView(root.body || root.documentElement, ok ? 'pending' : 'invalid')).catch(invalid);
    return;
  }
  if (!invite) return invalid();
  if (!config.KAKAO_REST_API_KEY) return setView(root.body || root.documentElement, 'unavailable');
  setView(root.body || root.documentElement, 'ready');

  start?.addEventListener('click', () => {
    start.disabled = true;
    const state = randomState();
    try {
      sessionStorage.setItem(`${STORE_PREFIX}${state}`, JSON.stringify({ invite }));
    } catch {
      return invalid();
    }
    const authorize = new URL('https://kauth.kakao.com/oauth/authorize');
    authorize.searchParams.set('client_id', config.KAKAO_REST_API_KEY);
    authorize.searchParams.set('redirect_uri', config.REDIRECT_URI);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', config.SCOPE);
    authorize.searchParams.set('state', state);
    location.assign(authorize.href);
  });
}

if (typeof document !== 'undefined') mountAlertConnect(document);
