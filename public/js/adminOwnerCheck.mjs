import {notOpenedYet} from './adminToday.mjs';
import {formatManwonAmount} from './utils/propertyPrice.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

export function ownerFreshness(item, state) {
  const owner = Date.parse(state?.owner_confirmed_at);
  const staff = Date.parse(item.last_verified_at);
  return Number.isFinite(owner) && (!Number.isFinite(staff) || owner > staff)
    ? {...item, last_verified_at:state.owner_confirmed_at, ownerFreshness:true} : item;
}

export function ownerPriceFields(task, type) {
  if (type === '단기임대') return {deposit:task.amount, price:task.monthly};
  return task.monthly === null ? {price:task.amount} : {deposit:task.amount, monthlyRent:task.monthly};
}

export function mountAdminOwnerCheck({rpc, onChanged, editPrice}) {
  const call = (suffix, args) => rpc(`pf_admin_owner_check_${suffix}`, args);
  const pending = new Set(), writing = new Set();
  async function load() {
    try {
      if (await rpc('pf_owner_check_enabled') !== true) return null;
      const state = await call('list');
      if (!Array.isArray(state?.listings) || !Array.isArray(state?.tasks)) throw new Error('Unknown owner check state');
      return state;
    } catch (error) {
      if (notOpenedYet(error)) return null;
      throw error;
    }
  }
  const review = (task, action) => call('review', {p_id:task.id,p_version:task.version,p_action:action});
  async function isCurrent(task) {
    return (await load())?.tasks.some(row => row.id === task.id && row.version === task.version) === true;
  }
  function button(label, action) {
    const el = Object.assign(document.createElement('button'), {type:'button',textContent:label,className:'admin-btn admin-btn--ghost'});
    el.addEventListener('click', action);
    return el;
  }
  function text(tag, textContent) { return Object.assign(document.createElement(tag), {textContent}); }
  function panel(title, trigger = document.activeElement) {
    const dialog = document.createElement('dialog');
    dialog.className = 'admin-owner-dialog';
    dialog.setAttribute('aria-label',title);
    const body = document.createElement('div');
    const status = text('p','');
    status.setAttribute('role','status');
    dialog.append(text('h2',title),body,status,button('닫기',() => dialog.close()));
    dialog.addEventListener('close', () => {dialog.remove(); if (trigger?.isConnected) trigger.focus();}, {once:true});
    document.body.append(dialog);
    dialog.showModal();
    const run = fn => async event => {
      const controls = [...body.querySelectorAll('button')];
      if (event.currentTarget.disabled) return;
      controls.forEach(el => {el.disabled = true;});
      status.textContent = '';
      try { await fn(); }
      catch (error) { status.textContent = error?.code === '22023' ? '거래 종류나 금액이 정리되지 않은 매물이라 링크를 만들 수 없습니다. 전화로 확인해 주세요.' : '처리 결과를 확인하지 못했습니다. 다시 열어서 확인해 주세요.'; }
      finally { controls.forEach(el => {el.disabled = false;}); }
    };
    return {dialog,body,status,run};
  }
  function linkButton(item, state) {
    return button('집주인에게 물어보기',event => {
      const {dialog,body,status,run} = panel('집주인에게 물어보기',event.currentTarget);
      let active = state?.active === true;
      const args = {p_listing_id:item.id};
      const say = words => {if (dialog.open) status.textContent = words;};
      const unknown = '링크 상태를 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.';
      async function readActive() {
        const row = (await load())?.listings.find(row => row.listing_id === item.id);
        if (typeof row?.active !== 'boolean') throw new Error('Unknown link status');
        active = row.active;
      }
      const change = (action, complete) => run(async () => {
        if (writing.has(item.id)) {say('링크 상태를 확인하는 중입니다. 잠시 후 다시 눌러 주세요.'); return;}
        writing.add(item.id);
        try {
          if (pending.has(item.id)) {
            try {await readActive();} catch {say(unknown); return;}
            if (action === 'cancel' && !active) {pending.delete(item.id); complete(); return;}
          }
          if (!dialog.open) return;
          if (action === 'issue' && active && !window.confirm('새 링크를 만들면 이전 링크는 쓸 수 없습니다. 새로 만들까요?')) return;
          let result;
          try {result = await call(action,args);}
          catch (error) {
            if (!saveResultUnknown(error)) {
              if (error?.code === '22023') throw error;
              say('처리하지 못했습니다. 다시 눌러 주세요.'); return;
            }
            pending.add(item.id);
            try {await readActive();} catch {say(unknown); return;}
            if (action === 'cancel' && !active) {pending.delete(item.id); complete(); return;}
            say(action === 'issue' && active ? '열려 있는 링크가 있지만 주소를 받지 못했습니다. 다시 누르면 새 링크를 만들지 묻습니다.' : unknown);
            return;
          }
          pending.delete(item.id);
          complete(result);
        } finally {writing.delete(item.id);}
      });
      const message = Object.assign(document.createElement('textarea'),{readOnly:true,rows:4});
      message.setAttribute('aria-label','복사할 문자 문구');
      const cancel = button('링크 취소',change('cancel',() => {
        active = false;
        if (!dialog.open) return;
        message.value = '';
        render();
        status.textContent = '링크를 취소했습니다.';
        void onChanged();
      }));
      function render() {issue.textContent = active ? '새 링크 만들기' : '링크 만들기'; body.replaceChildren(issue,...(active ? [cancel] : []));}
      const issue = button('링크 만들기',change('issue',link => {
        if (!dialog.open) return;
        if (!/^[a-f0-9]{64}$/.test(link?.token) || !link?.id) throw new Error('Unknown link');
        active = true;
        const url = new URL('/jamsilsari/owner-check.html', location.origin);
        url.hash = link.token;
        message.value = `안녕하세요, 롯데부동산입니다. 아래 링크에서 매물의 거래 가능 여부를 알려 주세요. 링크는 14일 동안 열립니다.\n${url}`;
        // Copying or opening the message app counts as sending; it only starts the 3-day reminder.
        let sent = false;
        const recordSent = async () => {
          if (sent) return;
          sent = true;
          try {if (!await call('sent',{p_id:link.id})) throw new Error('Inactive link'); void onChanged();}
          catch {sent = false; status.textContent = '보낸 날짜를 기록하지 못했습니다. 링크는 그대로 쓸 수 있어요.';}
        };
        const copy = button('문구와 링크 복사',run(async () => {
          try {await navigator.clipboard.writeText(message.value); status.textContent = '복사했습니다. 집주인에게 보내 주세요.'; await recordSent();}
          catch {message.focus(); message.select(); status.textContent = '선택된 문구를 직접 복사해 주세요.';}
        }));
        const sms = text('a','문자 앱 열기');
        sms.className = 'admin-btn admin-btn--ghost';
        const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        sms.href = `sms:${ios ? '&' : '?'}body=${encodeURIComponent(message.value)}`;
        sms.addEventListener('click',() => {void recordSent();});
        body.replaceChildren(text('p','문자는 직접 보내 주세요. 3일 동안 답이 없으면 오늘 할 일에 알려 드려요.'),message,copy,sms,cancel);
        copy.focus();
        void onChanged();
      }));
      render();
    });
  }
  function openTasks() {
    const {dialog,body,status,run} = panel('집주인이 답했어요');
    status.textContent = '불러오는 중입니다.';
    const render = async () => {
      const state = await load();
      if (!dialog.open) return;
      body.replaceChildren();
      for (const task of state?.tasks || []) {
        const row = document.createElement('section');
        const amount = value => formatManwonAmount(value) || '없음';
        const note = task.overdue ? '보낸 지 3일이 지났지만 아직 답이 없어요.' : {
          closed:'거래됐다고 답했어요. 반영을 누르면 매물이 내려갑니다.',
          price:task.answer === 'price' ? `바뀐 금액: ${task.monthly === null ? amount(task.amount) : `보증금 ${amount(task.amount)}, 임대료 ${amount(task.monthly)}`}` : '',
        }[task.answer];
        row.append(text('h3',task.title || '매물'),text('p',note));
        const settle = action => run(async () => {
          const saved = await review(task,action);
          await render();
          status.textContent = saved ? '처리했습니다.' : '답변이 달라져 목록을 새로 불러왔습니다.';
          void onChanged();
        });
        if (task.answer === 'closed') row.append(button('거래 완료로 반영',settle('apply_closed')));
        if (task.answer === 'price') row.append(button('수정 화면에서 반영',run(async () => {
          if (!await isCurrent(task)) {await render(); status.textContent = '답변이 달라져 목록을 새로 불러왔습니다.'; return;}
          if (await editPrice(task, () => dialog.close()) === false) status.textContent = '수정 화면을 열지 못했습니다.';
        })));
        row.append(button(task.overdue ? '전화로 확인했어요' : '반영하지 않기',settle('ignore')));
        body.append(row);
      }
      status.textContent = body.children.length ? '' : '처리할 답변이나 미응답이 없습니다.';
    };
    render().catch(() => {status.textContent = '답변을 불러오지 못했습니다. 다시 열어 주세요.';});
  }
  return {load, linkButton, openTasks, isCurrent, finishPrice:task => review(task,'apply_price')};
}
