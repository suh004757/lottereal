// Each admin connects their own Telegram. Until the bot server answers, the section only says it is not ready yet.
import {saveResultUnknown} from './adminBoard.mjs';

export function telegramLink(bot,code) {
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot ?? '') && /^[0-9a-f]{64}$/.test(code ?? '') ? `https://t.me/${bot}?start=${code}` : null;
}
const KEY_ERRORS = {shape:'토큰 모양이 아닙니다. 텔레그램에서 받은 글자를 빠짐없이 붙여 넣어 주세요.',refused:'텔레그램이 이 토큰을 모른다고 합니다. 새로 받은 토큰인지 확인해 주세요.',
  other_bot:'다른 봇의 토큰입니다. 롯데부동산 봇의 토큰을 넣어 주세요.',login:'로그인을 다시 한 뒤 저장해 주세요.'};
export function mountMessengerKey(form,save) {
  const field = form.elements.namedItem('key'), button = form.querySelector('button'), line = form.querySelector('[role=status]');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const key = field.value.trim();
    if (!key) { line.textContent = '토큰을 붙여 넣어 주세요.'; field.focus(); return; }
    button.disabled = true; line.textContent = '텔레그램에 확인하는 중입니다.';
    const error = await save(key).catch(() => 'server');
    field.value = error ? key : '';
    line.textContent = error ? KEY_ERRORS[error] ?? '저장하지 못했습니다. 잠시 후 다시 눌러 주세요.' : '바꿨습니다. 봇이 새 토큰으로 일합니다.';
    button.disabled = false;
  });
}
export async function mountAdminMessenger(section,{bot,call,ready}) {
  const line = section.querySelector('[data-messenger-status]'), actions = section.querySelector('[data-messenger-actions]');
  const unknown = '연결 상태를 확인하지 못했습니다. 다시 누르면 상태부터 확인합니다.';
  let pending = false;
  const linked = async () => {
    const state = await call('status');
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Unknown messenger status');
    return state.channel === 'telegram';
  };
  if (!bot || !await ready().catch(() => false)) { line.textContent = '아직 준비 중입니다. 준비되면 여기에 연결 단추가 나옵니다.'; return; }
  const button = (label,run,primary = false) => {
    const node = document.createElement('button');
    node.type = 'button'; node.className = primary ? 'admin-primary' : 'admin-btn'; node.textContent = label;
    node.addEventListener('click',async () => {
      node.disabled = true;
      try { await run(); } catch { line.textContent = '처리하지 못했습니다. 잠시 후 다시 눌러 주세요.'; }
      node.disabled = false;
    });
    return node;
  };
  async function change(action, complete) {
    const desired = action === 'code';
    if (pending) {
      try { const on = await linked(); if (on === desired) {pending = false; showState(on); return;} }
      catch {line.textContent = unknown; return;}
    }
    if (!section.isConnected) return;
    if (action === 'stop' && !window.confirm('텔레그램 연결을 끊을까요?')) return;
    let result;
    try {result = await call(action);}
    catch (error) {
      if (!saveResultUnknown(error)) throw error;
      pending = true;
      try { const on = await linked(); if (on === desired) {pending = false; showState(on); return;} }
      catch {line.textContent = unknown; return;}
      line.textContent = desired ? '연결 주소를 받지 못했습니다. 다시 누르면 연결 상태를 확인한 뒤 새 주소를 받습니다.' : unknown;
      return;
    }
    pending = false;
    if (section.isConnected) complete(result);
  }
  function showLink(result) {
    const url = telegramLink(bot,result?.code);
    if (!url) {pending = true; line.textContent = '연결 주소를 받지 못했습니다. 다시 눌러 주세요.'; return;}
    const open = document.createElement('a');
    open.className = 'admin-primary'; open.href = url; open.target = '_blank'; open.rel = 'noopener noreferrer'; open.textContent = '텔레그램 열고 시작 누르기';
    line.textContent = '아래 단추를 누르고, 텔레그램에서 "시작"을 누르면 끝입니다. 10분 안에 한 번만 쓸 수 있습니다.';
    actions.replaceChildren(open,button('연결됐는지 확인',refresh)); open.focus();
  }
  async function refresh() {
    showState(await linked());
  }
  function showState(on) {
    if (!section.isConnected) return;
    line.textContent = on ? '내 텔레그램이 연결돼 있습니다.' : '아직 연결하지 않았습니다.';
    actions.replaceChildren(on ? button('연결 끊기',() => change('stop',() => showState(false)))
      : button('내 텔레그램 연결',() => change('code',showLink),true));
  }
  return refresh().catch(() => {line.textContent = '연결 상태를 불러오지 못했습니다. 화면을 새로 불러와 주세요.';});
}
