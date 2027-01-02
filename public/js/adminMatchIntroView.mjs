import {seekSummary} from '../jamsilsari/js/seekModel.mjs';
import {matchDetails,matchPrice} from './adminSeekMatch.mjs';
import {introMessage} from './adminMatchIntro.mjs';
import {notOpenedYet} from './adminToday.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

const REASONS = {price:'가격',location:'위치',condition:'상태',timing:'시기',other_contract:'다른 집 계약',other:'기타'};
const OUTCOMES = {introduced:'소개함',viewed:'집 보러 감',contract:'계약',mismatch:'안 맞음'};
const phoneOk = value => /^0\d{8,10}$/.test(value ?? '');
function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text,fn,primary = false) {
  const btn = el('button',text,primary ? 'admin-primary' : 'admin-btn admin-btn--ghost');
  btn.type = 'button';
  btn.addEventListener('click',fn);
  return btn;
}

export function mountAdminMatchIntro(root,api,{load,loadPhone,onChanged} = {}) {
  const feedback = el('p'); feedback.setAttribute('role','status'); feedback.tabIndex = -1;
  const body = el('div');
  root.append(feedback,body);
  let generation = 0;

  function card(item, mode) {
    const {seek,listing,source,targetId,priceKey,state,place,reasons} = item;
    const request = source === 'request';
    const summary = seekSummary(seek);
    const row = el('li',undefined,'joint-ledger__card match-intro__card');
    const info = el('div',undefined,'joint-ledger__summary');
    info.append(el('h3',`손님 조건: ${summary.type} ${seek.places.join(', ')}`),el('p',summary.price));
    const details = [seek.rooms && `방 ${seek.rooms}`,seek.move_in && `입주 ${seek.move_in}`,...(seek.needs ?? [])].filter(Boolean);
    if (details.length) info.append(el('p',details.join(', ')));
    info.append(el('h4',request ? '집 내놓기 요청' : '우리 매물'),
      el('p',[place,request ? listing.row.category : listing.row.title].filter(Boolean).join(' / ')),
      el('p',matchPrice(listing)),el('p',[...reasons,...matchDetails(seek,{move_in:listing.row.move_in})].join(', ')));
    row.append(info);
    const controls = el('div',undefined,'match-intro__controls');
    const actions = el('div',undefined,'match-intro__actions');
    const status = el('p'); status.setAttribute('role','status');
    controls.append(actions,status); row.append(controls);
    let busy = false;
    async function change(action,reason = null) {
      if (busy) return;
      busy = true;
      const fields = Array.from(controls.querySelectorAll('button, select, input')).filter(control => !control.disabled);
      fields.forEach(control => {control.disabled = true;});
      const token = generation;
      status.textContent = '저장하는 중…';
      try {
        const saved = await api.rpc('pf_admin_match_intro_action',{
          p_seek_id:seek.id,p_source:source,p_target_id:targetId,p_price_key:mode === 'history' ? state.price_key : priceKey,
          p_revision:state?.revision ?? 0,p_action:action,p_reason:reason,
        });
        if (token === generation) await activate('저장했습니다.',action === 'introduce' || action === 'confirm_owner' ? saved : null);
        onChanged?.();
      } catch (error) {
        if (token !== generation) return;
        if (['40001','23514'].includes(error?.code)) {await activate('다른 직원이 먼저 변경했거나 조건이 바뀌었습니다.');return;}
        if (saveResultUnknown(error)) {
          await activate('저장됐는지 확인하지 못했습니다. 아래에서 현재 상태를 확인해 주세요.');
          return;
        }
        status.textContent = '저장하지 못했습니다. 다시 시도해 주세요.';
        fields.forEach(control => {control.disabled = false;});
      } finally {busy = false;}
    }
    if (mode !== 'history') {
      actions.append(button('소개하기',()=>change('introduce'),true),button('이번엔 안 함',()=>change('skip')),button('나중에',()=>change('later')));
      return row;
    }

    row.dataset.introPair = JSON.stringify([seek.id,source,targetId]);
    info.append(el('p',OUTCOMES[state.outcome] ?? '소개하기로 결정함'));
    if (state.outcome === 'contract') return row;

    if (!state.outcome && request && !state.owner_confirmed_at) {
      const prompt = el('strong','집주인에게 먼저 전화하세요'); prompt.tabIndex = -1;
      const link = el('a','집 내놓기 요청 열기','admin-btn admin-btn--ghost');
      link.href = `#listing-requests/${encodeURIComponent(targetId)}`;
      const label = el('label',undefined,'match-intro__confirm');
      const check = el('input'); check.type = 'checkbox'; label.append(check,'집주인에게 소개해도 된다고 확인했어요');
      const confirm = button('확인하고 문구 열기',()=>change('confirm_owner'),true);
      confirm.disabled = true;
      check.addEventListener('change',()=>{confirm.disabled = !check.checked || busy;});
      controls.prepend(prompt,link,label); actions.append(confirm);
    } else if (!state.outcome) {
      const label = el('label',undefined,'joint-ledger__field');
      const text = el('textarea'); text.rows = 4; text.value = introMessage(item);
      label.append('손님에게 보낼 문구',text);
      controls.prepend(label,el('p','집주인 이름, 연락처, 상세 동호수는 넣지 마세요.'));
      const contact = el('div',undefined,'match-intro__actions');
      contact.append(button('복사',async ()=>{
        try {await navigator.clipboard.writeText(text.value);status.textContent = '문구를 복사했습니다.';}
        catch {text.focus();text.select();status.textContent = '문구를 선택했습니다. 직접 복사해 주세요.';}
      }));
      function addContact(phone) {
        const sms = el('a','문자 앱 열기','admin-btn admin-btn--ghost');
        const call = el('a','전화하기','admin-btn admin-btn--ghost');
        const update = () => {sms.href = `sms:${phone}${/iPad|iPhone|iPod/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(text.value)}`;};
        update(); text.addEventListener('input',update);
        call.href = `tel:${phone}`; contact.prepend(sms,call);
      }
      const getContact = button('손님 연락 수단 보기',async ()=>{
        getContact.disabled = true;
        try {
          const phone = await loadPhone(seek.id);
          if (!phoneOk(phone)) throw new Error();
          if (contact.isConnected) {addContact(phone);getContact.remove();contact.querySelector('a')?.focus();}
        } catch {status.textContent = '손님 연락처를 불러오지 못했습니다.';getContact.disabled = false;}
      });
      contact.append(getContact); controls.insertBefore(contact,actions);
      actions.append(button('소개함',()=>change('introduced'),true));
    } else {
      if (state.outcome === 'introduced') actions.append(button('집 보러 감',()=>change('viewed')));
      actions.append(button('계약',()=>change('contract')));
    }
    const reasonLabel = el('label',undefined,'joint-ledger__field');
    const reason = el('select'); reason.add(new Option('이유를 골라 주세요',''));
    for (const [value,label] of Object.entries(REASONS)) reason.add(new Option(label,value));
    reasonLabel.append('안 맞는 이유',reason);
    const mismatch = button('안 맞음',()=>{if (reason.value) change('mismatch',reason.value);});
    mismatch.disabled = true;
    reason.addEventListener('change',()=>{mismatch.disabled = !reason.value || busy;});
    const mismatchRow = el('div',undefined,'match-intro__actions'); mismatchRow.append(reasonLabel,mismatch);
    controls.insertBefore(mismatchRow,status);
    return row;
  }

  function group(title,items,mode) {
    const section = el('section',undefined,'match-intro__group');
    section.append(el('h2',`${title} ${items.length}건`));
    const list = el('ul',undefined,'admin-listing-cards joint-ledger__list');
    for (const item of items) list.append(card(item,mode));
    section.append(list);
    return section;
  }

  async function activate(notice = '', focusState = null) {
    const token = ++generation;
    feedback.textContent = '불러오는 중…'; body.replaceChildren();
    try {
      const candidates = await load();
      if (token !== generation) return;
      if (focusState) {
        const chosen = candidates.history.findIndex(item => item.seek.id === focusState.seek_id && item.source === focusState.source && item.targetId === focusState.target_id);
        if (chosen > 0) candidates.history.unshift(...candidates.history.splice(chosen,1));
      }
      feedback.textContent = notice || (candidates.pending.length ? '' : '새 소개 후보가 없습니다.');
      body.append(group('소개 후보',candidates.pending,'pending'));
      if (candidates.history.length) body.append(group('소개 기록',candidates.history,'history'));
      if (candidates.near.length) body.append(group('확인해 볼 매물',candidates.near,'near'));
      if (focusState) {
        const key = JSON.stringify([focusState.seek_id,focusState.source,focusState.target_id]);
        const selected = Array.from(body.querySelectorAll('[data-intro-pair]')).find(node => node.dataset.introPair === key);
        (selected?.querySelector('textarea, strong[tabindex]') ?? feedback).focus();
      } else if (notice) feedback.focus();
    } catch (error) {
      if (token !== generation) return;
      feedback.textContent = notOpenedYet(error) ? '소개 기능을 아직 열지 않았습니다.' : '소개 후보를 불러오지 못했습니다.';
      body.append(button('다시 확인',()=>activate()));
    }
  }
  return {activate,clear() {generation++;body.replaceChildren();feedback.textContent = '';}};
}
