import {dateLabel,seoulDay,visitWeeklyPrice,VISIT_REASONS,VISIT_STATES,VISIT_TIMES} from '../jamsilsari/js/visitModel.mjs';
import {price} from '../jamsilsari/js/requestStatusModel.mjs';
import {notOpenedYet} from './adminToday.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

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
      root.hidden = !offset && !message.textContent;
    } catch (error) {
      root.hidden = notOpenedYet(error);
      if (!root.hidden) {message.textContent = '집 보기 요청을 불러오지 못했습니다.';more.textContent = '다시 불러오기';more.hidden = false;}
    } finally {loading = false;more.disabled = false;}
  }
  more.addEventListener('click',() => load(more.textContent === '다시 불러오기'));

  function card(row) {
    const item = el('article',null,'admin-visit');
    const displayPrice = row.transaction_type === '단기임대' ? visitWeeklyPrice(row) : price(row);
    item.append(el('h4',[row.listing_number && `매물번호 ${row.listing_number}`,row.dong,row.transaction_type,displayPrice].filter(Boolean).join(', ')),
      el('p',`${VISIT_STATES[row.status]}${row.reason ? `: ${VISIT_REASONS[row.reason]}` : ''}`,'admin-visit-result'));
    if (row.status === 'confirmed') item.append(el('p',`약속: ${dateLabel(row.agreed_day)} ${VISIT_TIMES[row.agreed_time]}`));
    const phone = el('a',row.phone,'admin-btn admin-btn--ghost');phone.href=`tel:${row.phone}`;
    item.append(phone);
    if (row.reason === 'traded') {
      const remove = el('a','매물 내리기','admin-btn admin-btn--ghost');remove.href='#properties';
      remove.addEventListener('click',event => {if (onListing) {event.preventDefault();onListing(row);}});
      item.append(remove);
    }
    if (row.forget_review_due === true) item.append(el('p','30일이 지났습니다. 필요 없으면 전화번호를 지워 주세요.'));
    if (row.can_forget === true) {
      const controls = el('div',null,'admin-visit-controls');
      const open = button('전화번호 지우기'), confirm = el('div',null,'admin-visit-forget-confirm');
      const erase = button('지우기'), keep = button('그대로 두기');
      confirm.hidden = true;
      open.setAttribute('aria-expanded','false');
      confirm.append(el('p','지우면 되돌릴 수 없습니다. 이 손님의 전화번호를 지울까요?'),erase,keep);
      open.addEventListener('click',() => {
        confirm.hidden = false;open.setAttribute('aria-expanded','true');keep.focus();
      });
      keep.addEventListener('click',() => {
        confirm.hidden = true;open.setAttribute('aria-expanded','false');open.focus();
      });
      erase.addEventListener('click',async () => {
        if (erase.disabled) return;
        erase.disabled = keep.disabled = open.disabled = true;
        try {
          await api.rpc('pf_admin_forget_visit',{p_id:row.id,p_revision:row.revision});
          item.remove();
          message.textContent = '전화번호를 지웠습니다.';
          await load();onChanged?.();
        } catch (error) {
          message.textContent = saveResultUnknown(error) ? '전화번호가 지워졌는지 확인하지 못했습니다. 목록을 다시 확인합니다.'
            : '전화번호를 지우지 못했습니다. 다시 눌러 주세요.';
          if (saveResultUnknown(error)) await load();
        } finally {
          erase.disabled = keep.disabled = open.disabled = false;
          message.focus();
        }
      });
      controls.append(open,confirm);item.append(controls);
      return item;
    }
    if (row.forget_review_due === true) return item;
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
      } catch (error) {
        message.textContent = saveResultUnknown(error) ? '저장됐는지 확인하지 못했습니다. 목록을 다시 확인합니다.'
          : '저장하지 못했습니다. 다시 눌러 주세요.';
        if (saveResultUnknown(error)) await load();
        message.focus();
      }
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
