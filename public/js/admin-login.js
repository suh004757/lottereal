import { APP_CONFIG } from './config/appConfig.js';
import {
  signInAdminWithGoogle,
  isGoogleSignInAvailable,
  signOutAdmin,
  getCurrentSessionUser
} from './services/authService.js';
import { consumeAdminDeepLink, rememberAdminDeepLink } from './adminDeepLinks.mjs';
import './adminTextSize.mjs';

const googleLoginButton = document.getElementById('googleLoginButton');
const googleLoginButtonText = document.getElementById('googleLoginButtonText');
const messageEl = document.getElementById('loginMessage');

let authUnavailable = true;
const SIMPLE = 'admin-simple-screen';

async function init() {
  bindEvents();
  const buildingReturn = 'admin-building-return';
  if (new URLSearchParams(location.search).get('return') === 'building') {
    try {sessionStorage.setItem(buildingReturn,String(Date.now()+15*60*1000));} catch { /* Use the usual landing page. */ }
  }

  // 잠실살이 sends staff here. Ask Google once, and only once if they come back without an account.
  const fromSite = new URLSearchParams(location.search).get('from') === 'jamsilsari';
  if (fromSite) {
    // A job started on the 사무소 화면 opens without the admin menus; 관리자 화면 opens everything.
    try {
      if (rememberAdminDeepLink()) sessionStorage.setItem(SIMPLE,'1');
      else sessionStorage.removeItem(SIMPLE);
    } catch { /* Use the usual landing page. */ }
    history.replaceState(null, '', 'login.html');
  }

  if (!APP_CONFIG.SUPABASE_URL || !APP_CONFIG.SUPABASE_KEY) {
    setButtonUnavailable();
    setMessage('로그인 서비스를 불러오지 못했습니다. 관리자에게 문의해 주세요.', 'error');
    return;
  }

  try {
    const existingUser = await getCurrentSessionUser();
    if (existingUser?.app_metadata?.role === 'admin') {
      setMessage('관리자 확인 완료. 관리 화면으로 이동합니다.', 'success');
      let building = false;
      try {building = Number(sessionStorage.getItem(buildingReturn)) > Date.now();sessionStorage.removeItem(buildingReturn);} catch { /* Use the usual landing page. */ }
      if (building) window.location.href = '../jamsilsari/building.html?view=admin';
      else {
        let simple = '';
        try {if (sessionStorage.getItem(SIMPLE)) simple = '?simple=1';sessionStorage.removeItem(SIMPLE);} catch { /* Open everything. */ }
        window.location.href = `./dashboard.html${simple}${consumeAdminDeepLink()}`;
      }
      return;
    }
    if (existingUser) {
      await signOutAdmin();
      setMessage('관리자 권한이 없는 계정입니다.', 'error');
    }

    const googleAvailable = await isGoogleSignInAvailable();
    if (!googleAvailable) {
      setButtonUnavailable();
      setMessage('현재 Google 로그인을 사용할 수 없습니다. 관리자에게 문의해 주세요.', 'error');
      return;
    }

    authUnavailable = false;
    googleLoginButton.disabled = false;
    googleLoginButtonText.textContent = 'Google 계정으로 계속';
    if (fromSite && !existingUser) googleLoginButton.click();
  } catch (error) {
    console.error('[Admin] Failed to initialize Google login:', error);
    setButtonUnavailable();
    setMessage('로그인 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
  }
}

function bindEvents() {
  googleLoginButton?.addEventListener('click', async () => {
    if (authUnavailable || googleLoginButton.disabled) return;

    setMessage('Google 로그인 화면으로 이동합니다.', 'info');
    googleLoginButton.disabled = true;
    googleLoginButtonText.textContent = 'Google로 이동 중';

    try {
      const result = await signInAdminWithGoogle();
      if (!result.success) {
        setMessage(result.error || 'Google 로그인을 시작하지 못했습니다.', 'error');
        restoreGoogleButton();
      }
    } catch (error) {
      console.error('[Admin] Google login error:', error);
      setMessage('Google 로그인을 시작하지 못했습니다. 다시 시도해 주세요.', 'error');
      restoreGoogleButton();
    }
  });
}

function restoreGoogleButton() {
  if (authUnavailable || !googleLoginButton) return;
  googleLoginButton.disabled = false;
  googleLoginButtonText.textContent = 'Google 계정으로 계속';
}

function setButtonUnavailable() {
  authUnavailable = true;
  if (googleLoginButton) googleLoginButton.disabled = true;
  if (googleLoginButtonText) googleLoginButtonText.textContent = 'Google 로그인 사용 불가';
}

function setMessage(text, status = 'info') {
  if (!messageEl) return;
  messageEl.textContent = text || '';
  messageEl.dataset.status = status;
}

init().catch((error) => {
  console.error('[Admin] Login bootstrap error:', error);
  setButtonUnavailable();
  setMessage('로그인 화면을 준비하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
});
