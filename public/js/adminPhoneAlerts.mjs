const TOKEN_RE = /^[a-f0-9]{64}$/;
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

export function phoneLink(token, code, origin = 'https://lottes.co.kr') {
  if (!TOKEN_RE.test(token) || !CODE_RE.test(code)) throw new Error('invalid phone credential');
  return `${origin}/admin/phone-alert.html#token=${token}&code=${code}`;
}

export function mountAdminPhoneAlerts(root, api, options = {}) {
  const reveal = root.querySelector('[data-phone-reveal]');
  const urlInput = root.querySelector('[data-phone-url]');
  const codeInput = root.querySelector('[data-phone-code]');
  const statusLine = root.querySelector('[data-phone-status]');
  const fold = root.querySelector('[data-phone-section]');
  const show = () => { if (fold) { fold.open = true; fold.scrollIntoView({block:'nearest'}); } };
  let busy = false;

  function message(value, kind = '') { statusLine.textContent = value; statusLine.dataset.status = kind; }
  function hideCredential() { reveal.hidden = true; urlInput.value = ''; codeInput.value = ''; }
  async function status() {
    try {
      const rows = await api.status();
      if (!Array.isArray(rows)) throw new Error('invalid status');
      if (rows.length && !rows[0].enabled) message('폰 알림은 준비 중입니다.');
      return new Map(rows.map(row => [row.label, row]));
    } catch {
      message('폰 알림 상태를 확인하지 못했습니다.');
      return new Map();
    }
  }
  async function create(label) {
    if (busy) return;
    busy = true; hideCredential(); show(); message('연결 링크를 만들고 있습니다.');
    try {
      const result = await api.link(label);
      urlInput.value = phoneLink(result.token, result.code, options.origin);
      codeInput.value = result.code;
      reveal.hidden = false;
      urlInput.focus();
      message('연결 링크를 만들었습니다. 받는 분에게만 전달해 주세요.', 'success');
    } catch { message('연결 링크를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error'); }
    finally { busy = false; }
  }
  async function disable(label) {
    if (busy) return;
    busy = true; hideCredential(); show(); message('폰 알림을 모두 끄고 있습니다.');
    try {
      if (await api.disable(label) !== true) throw new Error('disable rejected');
      message('이 받는 사람의 폰 알림을 모두 껐습니다.', 'success');
    } catch { message('폰 알림을 끄지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error'); }
    finally { busy = false; }
  }
  function bindCopy(selector, input, label) {
    root.querySelector(selector).addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); message(`${label}를 복사했습니다.`, 'success'); }
      catch { input.select(); message('선택된 내용을 직접 복사해 주세요.', 'error'); }
    });
  }
  bindCopy('[data-copy-phone-url]', urlInput, '연결 링크');
  bindCopy('[data-copy-phone-code]', codeInput, '연결 번호');
  window.addEventListener('pagehide', hideCredential);
  return { status, create, disable, hideCredential };
}
