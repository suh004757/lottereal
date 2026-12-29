import {dateLabel,seoulDay,VISIT_REASONS,VISIT_STATES,VISIT_TIMES} from '../jamsilsari/js/visitModel.mjs';
import {price} from '../jamsilsari/js/requestStatusModel.mjs';
import {notOpenedYet} from './adminToday.mjs';

export function mountAdminVisits(root,api,{onChanged,onListing} = {}) {
  if (!root) return () => {};
  const el = (tag,text,className) => Object.assign(root.ownerDocument.createElement(tag),{textContent:text ?? '',className:className ?? ''});
  const button = text => Object.assign(el('button',text,'admin-btn admin-btn--ghost'),{type:'button'});
  const message = el('p'), rows = el('div'), more = button('집 보기 요청 더 보기');
  message.setAttribute('role','status');message.tabIndex = -1;
  root.replaceChildren(el('h3','집 보기 요청'), rows, message, more);
  root.hidden = true; more.hidden = true;
  let offset = 0, loading = false;
  async function load(reset = true) {
    if (loading) return;
    loading = true;more.disabled = true;
    try {
      const results = await api.rpc('pf_admin_list_visits',{p_offset:reset ? 0 : offset});
      if (reset) {rows.replaceChildren();offset = 0;}
      rows.append(...results.map(card));offset += results.length;
      more.hidden = results.length < 50;
      root.hidden = !offset;
    } catch (error) {
      root.hidden = notOpenedYet(error);
      if (!root.hidden) {message.textContent = '집 보기 요청을 불러오지 못했습니다.';more.textContent = '다시 불러오기';more.hidden = false;}
    } finally {loading = false;more.disabled = false;}
  }
  more.addEventListener('click',() => load(more.textContent === '다시 불러오기'));

  function card(row) {
    const item = el('article',null,'admin-visit');
    item.append(el('h4',[row.listing_number && `매물번호 ${row.listing_number}`,row.dong,row.transaction_type,price(row)].filter(Boolean).join(', ')),
      el('p',`${VISIT_STATES[row.status]}${row.reason ? `: ${VISIT_REASONS[row.reason]}` : ''}`,'admin-visit-result'));
    if (row.status === 'confirmed') item.append(el('p',`약속: ${dateLabel(row.agreed_day)} ${VISIT_TIMES[row.agreed_time]}`));
    const contact = el('div',null,'admin-visit-contact');
    if (row.name) contact.append(el('span',`이름: ${row.name}`));
    const phone = el('a',row.phone,'admin-btn admin-btn--ghost');phone.href=`tel:${row.phone}`;
    contact.append(phone,el('span',`이사 시기: ${row.move_in}`));item.append(contact);
    if (row.reason === 'traded') {
      const remove = el('a','매물 내리기','admin-btn admin-btn--ghost');remove.href='#properties';
      remove.addEventListener('click',event => {if (onListing) {event.preventDefault();onListing(row);}});
      item.append(remove);
    }
    const today = seoulDay();
    const canCancel = row.status === 'confirmed' && row.agreed_day >= today;
    if (row.status !== 'new' && !canCancel) return item;
    const controls = el('div',null,'admin-visit-controls');let busy = false;
    async function save(day,time,reason) {
      if (busy) return;busy = true;
      const buttons = [...controls.querySelectorAll('button:enabled')];buttons.forEach(b => b.disabled = true);
      try {
        await api.rpc('pf_admin_update_visit',{p_id:row.id,p_revision:row.revision,p_day:day,p_time:time,p_reason:reason});
        await load();onChanged?.();message.textContent = '처리 결과를 저장했습니다.';message.focus();
      } catch {message.textContent = '저장하지 못했습니다. 요청을 다시 열어 확인해 주세요.';message.focus();}
      finally {busy = false;buttons.forEach(b => b.disabled = false);}
    }
    if (row.status === 'new') {
      for (const day of row.preferred_days) {
        const label = dateLabel(day), group = el('div',null,'admin-visit-day');
        group.setAttribute('role','group');group.setAttribute('aria-label',label);
        const slots = el('div',null,'admin-visit-slots');
        for (const time of row.preferred_times) {
          const choose = button(VISIT_TIMES[time]);
          choose.disabled = day < today;
          choose.addEventListener('click',() => save(day,time,null));slots.append(choose);
        }
        const date = el('time',label);date.dateTime = day;
        group.append(date,slots);
        controls.append(group);
      }
    }
    const reject = button(canCancel ? '약속 취소하기' : '어려워요'), reasons = el('div',null,'admin-visit-reasons');
    reasons.hidden = true;reject.setAttribute('aria-expanded','false');
    for (const [key,label] of Object.entries(VISIT_REASONS)) {
      const reason = button(label);reason.addEventListener('click',() => save(null,null,key));reasons.append(reason);
    }
    reject.addEventListener('click',() => {reasons.hidden = !reasons.hidden;reject.setAttribute('aria-expanded',String(!reasons.hidden));if (!reasons.hidden) reasons.firstElementChild.focus();});
    controls.append(reject,reasons);item.append(controls);
    return item;
  }
  return load;
}
