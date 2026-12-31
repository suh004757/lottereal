import {ENABLE_SIGN_IN} from './config.mjs';
import {readAndClearInvite, claimOfficeInvite, DECLARATION} from './officeInvite.mjs';

const message = document.querySelector('#invite-message');
const actions = document.querySelector('#invite-actions');
let token = null;
let generation = 0;
let active = true;

try { token = readAndClearInvite(location, history); }
catch { location.replace('/jamsilsari/office-invite.html'); }

window.addEventListener('pagehide', () => { active = false; generation++; token = null; });
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });

function show(text, ...nodes) {
  if (!active) return;
  message.textContent = text;
  actions.replaceChildren(...nodes);
}

function button(label, fn) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'button primary';
  node.textContent = label;
  node.addEventListener('click', fn);
  return node;
}

async function init() {
  if (!ENABLE_SIGN_IN) { token = null; return; }
  if (!token) { show('이 탭에 유효한 초대가 없습니다. 원래 초대 링크를 다시 열어 주세요.'); return; }
  const {getClient, officeInviteClient} = await import('./client.mjs');
  if (!active) return;
  const client = getClient(true);
  async function identity() {
    const {data, error} = await client.auth.getSession();
    if (error) throw error;
    const session = data?.session;
    if (!session?.access_token || !session.user?.id) return null;
    const result = await client.auth.getUser(session.access_token);
    if (result.error || result.data?.user?.id !== session.user.id) throw Error('Session not confirmed');
    return {id:session.user.id, email:result.data.user.email, access:session.access_token};
  }
  async function refresh() {
    const current = ++generation;
    show('로그인 계정을 확인하는 중입니다.');
    try {
      const actor = await identity();
      if (!active || current !== generation) return;
      if (!actor) {
        // Login in a separate tab so the invite never enters navigation or storage.
        const login = document.createElement('a');
        login.href = 'login.html';
        login.target = '_blank';
        login.rel = 'noopener noreferrer';
        login.textContent = '새 탭에서 로그인';
        show('로그인 후 이 탭으로 돌아와 계정을 확인해 주세요.', login, ' ', button('로그인 확인', refresh));
        return;
      }
      if (!actor.email) { show('로그인 이메일을 확인할 수 없습니다.'); return; }
      const declared = document.createElement('input');
      declared.type = 'checkbox';
      const declaration = document.createElement('label');
      declaration.className = 'check';
      declaration.append(declared, document.createTextNode(` ${DECLARATION}`));
      const note = document.createElement('p');
      note.className = 'fine';
      note.textContent = '대표와 소속공인중개사는 매물을 바로 올리고, 중개보조원은 적어서 승인을 요청해요. 역할이 사실과 다르면 사무소 이용이 멈출 수 있어요.';
      const accept = button('이 계정으로 수락', async () => {
        if (!active || current !== generation || !token || !declared.checked) return;
        const invite = token;
        token = null;
        show('초대를 처리하는 중입니다.');
        try {
          const verified = await identity();
          if (!active) return;
          if (verified?.id !== actor.id) { show('계정이 바뀌었습니다. 원래 초대 링크를 다시 열어 주세요.'); return; }
          const scoped = officeInviteClient(verified.access);
          const result = await claimOfficeInvite(scoped.rpc.bind(scoped), invite, true, true);
          const office = document.createElement('a');
          office.href = 'office.html';
          office.className = 'button primary';
          office.textContent = '우리 사무소 매물 보기';
          show({accepted:'사무소에 연결되었습니다.', invalid:'사용할 수 없는 초대입니다. 이미 사용했거나 만료되었거나 현재 계정으로 수락할 수 없습니다.', unavailable:'사무소 초대 서비스는 아직 이용할 수 없습니다.', unknown:'수락 결과를 확인하지 못했습니다. 다시 요청하기 전에 계정 상태를 확인해 주세요.'}[result],...(result === 'accepted' ? [office] : []));
        } catch { show('계정을 확인하지 못했습니다. 원래 초대 링크를 다시 열어 주세요.'); }
      });
      accept.disabled = true;
      declared.addEventListener('change', () => { accept.disabled = !declared.checked; });
      show(`${actor.email}로 사무소 초대를 수락합니다.`, declaration, note, accept);
    } catch {
      if (current === generation) show('로그인 상태를 확인하지 못했습니다.', button('다시 확인', refresh));
    }
  }
  await refresh();
}

init().catch(() => show('사무소 초대 서비스를 불러오지 못했습니다.'));
