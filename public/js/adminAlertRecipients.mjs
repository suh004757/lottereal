const STATUS_LABELS = Object.freeze({
  invited: '링크 보냄', pending: '연결 중', active: '받는 중',
  disconnected: '끊김', expired: '링크 만료',
});
const INVITE_RE = /^[0-9a-f]{64}$/;

function text(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  return node;
}

function button(label, action, className = 'admin-btn') {
  const node = text('button', className, label);
  node.type = 'button';
  node.dataset.action = action;
  return node;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium' }).format(date);
}

export function inviteUrl(raw, origin = 'https://lottes.co.kr') {
  if (!INVITE_RE.test(raw)) throw new Error('invalid invite');
  return `${origin}/admin/alert-connect.html#invite=${raw}`;
}

export function mountAlertRecipients(root, api, options = {}) {
  const list = root.querySelector('[data-recipient-list]');
  const empty = root.querySelector('[data-recipient-empty]');
  const listError = root.querySelector('[data-recipient-error]');
  const retry = root.querySelector('[data-recipient-retry]');
  const status = root.querySelector('[data-page-status]');
  const form = root.querySelector('[data-invite-form]');
  const reveal = root.querySelector('[data-invite-reveal]');
  const inviteInput = root.querySelector('[data-invite-url]');
  let busy = false, loadVersion = 0;

  function message(value, kind = '') {
    status.textContent = value;
    status.dataset.status = kind;
    status.hidden = !value;
  }

  function hideInvite() {
    reveal.hidden = true;
    inviteInput.value = '';
  }

  function render(rows, phones = new Map()) {
    list.replaceChildren();
    const safeRows = Array.isArray(rows) ? rows : [];
    empty.hidden = safeRows.length > 0;
    for (const row of safeRows) {
      const item = document.createElement('li');
      item.className = 'recipient-row';
      item.dataset.label = String(row.label || '');
      const identity = text('div', 'recipient-row__identity', '');
      identity.append(text('strong', '', String(row.name || '이름 없음')));
      const state = text('span', `recipient-status recipient-status--${String(row.status || '')}`, STATUS_LABELS[row.status] || '상태 확인 필요');
      state.setAttribute('aria-label', `상태: ${state.textContent}`);
      const connected = text('time', 'admin-meta', row.connected_at ? `연결한 날: ${formatDate(row.connected_at)}` : '연결한 날: 아직 없음');
      if (row.connected_at) connected.dateTime = String(row.connected_at);
      const actions = text('div', 'recipient-row__actions', '');
      const reconnect = button('다시 연결 링크', 'reconnect');
      reconnect.dataset.name = String(row.name || '');
      const stop = button('그만 받기', 'stop');
      const phone = phones.get(row.label);
      stop.hidden = row.status === 'disconnected' && !(phone?.active_count > 0);
      actions.append(reconnect, stop);
      if (phone) {
        const count = Number(phone.active_count) || 0;
        identity.append(text('span', 'admin-meta', count && phone.enabled ? `폰 알림: ${count}대 켜짐` : '폰 알림: 꺼짐'));
        const link = button('폰 알림 링크 만들기', 'phone-link');
        link.disabled = !phone.enabled;
        const disable = button('폰 알림 모두 끄기', 'phone-disable');
        disable.hidden = !count;
        const more = text('details', 'recipient-row__more', '');
        more.append(text('summary', '', '폰 알림 설정'), link, disable);
        actions.append(more);
      }
      item.append(identity, state, connected, actions);
      list.append(item);
    }
  }

  async function load({ quiet = false } = {}) {
    const version = ++loadVersion;
    if (retry) retry.disabled = true;
    if (!quiet) message('받는 사람을 불러오는 중입니다.');
    try {
      const [rows, phones] = await Promise.all([api.list(), options.phone?.status()]);
      if (version !== loadVersion) return;
      if (!Array.isArray(rows)) throw new Error('invalid recipients');
      render(rows, phones);
      if (listError) listError.hidden = true;
      if (retry) retry.hidden = true;
      if (!quiet) message('');
    } catch {
      if (version !== loadVersion) return;
      list.replaceChildren();
      empty.hidden = true;
      if (listError) {
        listError.textContent = '목록을 불러오지 못했습니다.';
        listError.hidden = false;
        if (!quiet) message('');
      } else message('목록을 불러오지 못했습니다.', 'error');
      if (retry) retry.hidden = false;
    } finally {
      if (retry && version === loadVersion) retry.disabled = false;
    }
  }
  retry?.addEventListener('click', () => { if (!busy) void load({ quiet: true }); });

  async function createInvite(name, label = null) {
    if (busy) return;
    busy = true;
    hideInvite();
    message('초대 링크를 만들고 있습니다.');
    try {
      const raw = await api.invite(name, label || null);
      inviteInput.value = inviteUrl(raw, options.origin);
      reveal.hidden = false;
      message('초대 링크를 만들었습니다. 이 화면에서 한 번만 확인할 수 있습니다.', 'success');
      await load({ quiet: true });
    } catch {
      message('초대 링크를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
    } finally {
      busy = false;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = String(new FormData(form).get('name') || '').trim();
    if (!name) return message('받는 사람 이름을 입력해 주세요.', 'error');
    createInvite(name);
  });

  root.querySelector('[data-copy-invite]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteInput.value);
      message('초대 링크를 복사했습니다.', 'success');
    } catch {
      inviteInput.select();
      message('복사하지 못했습니다. 링크를 선택해 직접 복사해 주세요.', 'error');
    }
  });

  list.addEventListener('click', async event => {
    const control = event.target.closest('button[data-action]');
    if (!control || busy) return;
    const row = control.closest('.recipient-row');
    const label = row?.dataset.label || '';
    if (!label) return message('받는 사람 정보를 확인할 수 없습니다.', 'error');
    if (control.dataset.action === 'phone-link') return options.phone?.create(label);
    if (control.dataset.action === 'phone-disable') {
      await options.phone?.disable(label);
      await load({ quiet: true });
      return;
    }
    if (control.dataset.action === 'reconnect') {
      await createInvite(control.dataset.name || '받는 사람', label);
      return;
    }
    busy = true;
    hideInvite();
    message('알림을 끊고 있습니다.');
    try {
      if (await api.stop(label) !== true) throw new Error('stop rejected');
      options.phone?.hideCredential();
      message('알림 중지를 요청했습니다. 잠시 뒤 적용됩니다.', 'success');
      await load({ quiet: true });
    } catch {
      message('알림을 끊지 못했습니다. 잠시 후 다시 시도해 주세요.', 'error');
    } finally {
      busy = false;
    }
  });

  window.addEventListener('pagehide', hideInvite);
  load();
  return { load };
}

export { STATUS_LABELS };
