// Each admin connects their own Telegram. Until the bot server answers, the section only says it is not ready yet.
export function telegramLink(bot,code) {
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot ?? '') && /^[0-9a-f]{64}$/.test(code ?? '') ? `https://t.me/${bot}?start=${code}` : null;
}
export async function mountAdminMessenger(section,{bot,call,ready}) {
  const line = section.querySelector('[data-messenger-status]'), actions = section.querySelector('[data-messenger-actions]');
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
  async function connect() {
    const url = telegramLink(bot,(await call('code'))?.code);
    if (!url) throw new Error('link');
    const open = document.createElement('a');
    open.className = 'admin-primary'; open.href = url; open.target = '_blank'; open.rel = 'noopener noreferrer'; open.textContent = '텔레그램 열고 시작 누르기';
    line.textContent = '아래 단추를 누르고, 텔레그램에서 "시작"을 누르면 끝입니다. 10분 안에 한 번만 쓸 수 있습니다.';
    actions.replaceChildren(open,button('연결됐는지 확인',refresh)); open.focus();
  }
  async function refresh() {
    const state = await call('status');
    const on = state?.channel === 'telegram';
    line.textContent = on ? '내 텔레그램이 연결돼 있습니다.' : '아직 연결하지 않았습니다.';
    actions.replaceChildren(on ? button('연결 끊기',async () => {
      if (!window.confirm('텔레그램 연결을 끊을까요?')) return;
      await call('stop'); await refresh();
    }) : button('내 텔레그램 연결',connect,true));
  }
  return refresh().catch(() => {line.textContent = '연결 상태를 불러오지 못했습니다. 화면을 새로 불러와 주세요.';});
}
