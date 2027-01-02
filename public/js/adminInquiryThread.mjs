import {boardDetailTable,saveResultUnknown} from './adminBoard.mjs';

const NAME_KEY = 'lr-admin-answer-name';
const LINK = /^[a-f0-9]{64}$/;
const when = value => new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'});
export const answerNotice = token => LINK.test(token || '')
  ? `안녕하세요, 롯데부동산입니다. 남겨 주신 문의에 답을 드렸습니다. 아래에서 보시고 이어서 물어보셔도 됩니다.\nhttps://lottes.co.kr/jamsilsari/inquiry.html#${token}` : null;

// What the customer reads, kept apart from 우리끼리 메모.
export function mountInquiryThread(row,root,{call,accountId,onAnswered,isCurrent = () => true,button}) {
  const accountNameKey = accountId ? `${NAME_KEY}:${accountId}` : '';
  const make = (tag,text = '',className = '') => Object.assign(document.createElement(tag),{textContent:text,className});
  const records = make('div'), notify = make('div'), form = make('form'), feedback = make('p');
  const field = (label,input) => { const node = make('label',label); node.append(input); return node; };
  const body = make('textarea'), name = make('input'), save = make('button','답 남기기','board-control board-primary');
  feedback.setAttribute('role','status');
  body.rows = 3; body.maxLength = 1000; body.required = true;
  name.maxLength = 40; name.required = true; name.placeholder = '예: 소속공인중개사 홍길동';
  try { localStorage.removeItem(NAME_KEY); } catch { /* Typed each time instead. */ }
  let prefillName = Boolean(accountNameKey);
  name.addEventListener('input',() => { prefillName = false; },{once:true});
  save.type = 'submit'; form.noValidate = true;
  form.append(field('손님에게 답하기',body),field('직책과 이름 (손님에게 보입니다)',name),save,feedback);
  root.append(make('h3','손님과 주고받은 글'),make('p','여기에 쓴 답은 손님이 내 문의 화면에서 봅니다. 전화로 답하셨다면 쓰지 않아도 됩니다.'),records,notify,form);

  let shown = [], unsure = null;
  const copies = (messages,text) => messages.filter(item => item.sender === 'office' && item.body?.trim() === text).length;
  function paint(messages) {
    shown = messages;
    records.replaceChildren(messages.length ? boardDetailTable(messages.map(item =>
      [`${item.sender === 'office' ? item.signed_as : '손님'} ${when(item.created_at)}`,item.body]),'손님과 주고받은 글') : make('p','아직 주고받은 글이 없습니다.'));
    notify.replaceChildren();
    if (messages.at(-1)?.sender === 'office' && row.phone) notify.append(button('답했다고 문자로 알리기',tell));
  }
  async function tell() {
    try {
      const text = answerNotice((await call('pf_admin_inquiry_link',{p_id:row.id}))?.token);
      if (!text || !isCurrent()) throw new Error('link');
      const words = make('textarea'); words.value = text; words.rows = 4; words.readOnly = true;
      const open = make('a','문자 앱 열기','board-control board-primary');
      const apple = /iPad|iPhone|iPod/.test(navigator.userAgent);
      open.href = `sms:${row.phone.replace(/[^+\d]/g,'')}${apple ? '&' : '?'}body=${encodeURIComponent(text)}`;
      const copied = make('p'); copied.setAttribute('role','status');
      notify.replaceChildren(field('보낼 문자',words),open,button('문구 복사',async () => {
        try { await navigator.clipboard.writeText(text); copied.textContent = '복사했습니다. 문자나 카카오톡에 붙여넣어 보내 주세요.'; }
        catch { words.select(); copied.textContent = '선택된 글을 직접 복사해 주세요.'; }
      }),copied);
      open.focus();
    } catch (error) {
      if (isCurrent()) feedback.textContent = saveResultUnknown(error) ? '링크를 받지 못했습니다. 다시 누르면 새 링크를 만듭니다.'
        : '문자에 넣을 링크를 만들지 못했습니다. 다시 눌러 주세요.';
    }
  }
  async function load() {
    records.textContent = '주고받은 글을 불러오는 중입니다.';
    try {
      const messages = await call('pf_admin_inquiry_thread',{p_id:row.id});
      if (!Array.isArray(messages)) throw new Error('thread');
      if (!isCurrent()) return;
      if (prefillName) {
        prefillName = false;
        try { name.value = localStorage.getItem(accountNameKey) || ''; } catch { /* Typed each time instead. */ }
      }
      paint(messages);
      return messages;
    } catch {
      if (isCurrent()) records.replaceChildren('주고받은 글을 불러오지 못했습니다. ',button('다시 불러오기',load));
    }
  }
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (save.disabled) return;
    const text = body.value.trim(), signed = name.value.trim();
    if (!text) { feedback.textContent = '답할 내용을 적어 주세요.'; body.focus(); return; }
    if (signed.length < 2) { feedback.textContent = '직책과 이름을 적어 주세요. 중개보조원은 중개보조원이라고 적어야 합니다.'; name.focus(); return; }
    save.disabled = true; feedback.textContent = '답을 저장하는 중입니다.';
    const finish = messages => {
      unsure = null;
      try { if (accountNameKey) localStorage.setItem(accountNameKey,signed); } catch { /* Typed again next time. */ }
      onAnswered?.();
      if (!isCurrent()) return;
      body.value = '';
      paint(messages);
      feedback.textContent = row.phone ? '답을 남겼습니다. 손님은 모르고 있으니 위의 단추로 문자를 보내 주세요.' : '답을 남겼습니다.';
      notify.querySelector('button')?.focus();
    };
    const unknown = '답이 저장됐는지 확인하지 못했습니다. 잠시 후 다시 눌러 주세요.';
    let before = copies(shown,text);
    try {
      // The last try may have been saved without an answer: look first, and send again only if it is not there.
      if (unsure?.text === text) {
        before = unsure.before;
        const messages = await load();
        if (!messages) { if (isCurrent()) feedback.textContent = unknown; return; }
        if (copies(messages,text) > before) { finish(messages); return; }
      }
      unsure = null;
      const messages = await call('pf_admin_inquiry_answer',{p_id:row.id,p_body:text,p_signed_as:signed});
      if (!Array.isArray(messages)) throw new Error('answer');
      finish(messages);
    } catch (error) {
      if (!isCurrent()) return;
      const messages = saveResultUnknown(error) ? await load() : shown;
      if (!isCurrent()) return;
      if (!messages) { unsure = {text,before}; feedback.textContent = unknown; }
      else if (saveResultUnknown(error) && copies(messages,text) > before) finish(messages);
      else feedback.textContent = '답을 저장하지 못했습니다. 다시 눌러 주세요.';
    } finally { save.disabled = false; }
  });
  void load();
}
