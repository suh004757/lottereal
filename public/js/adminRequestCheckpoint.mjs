import {CHECKPOINT_RESULTS} from '../jamsilsari/js/requestCheckpoint.mjs';
import {saveResultUnknown} from './adminBoard.mjs';

const localDay = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short'}).format(date);
export function checkpointDateBounds(date) {
  const min = localDay(date);
  const limit = new Date(`${min}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate()+30);
  return {min,max:limit.toISOString().slice(0,10)};
}

// A follow-up day has come, or someone looking for a home has never been answered.
// New 집 내놓기 요청 already has its own line in 오늘 할 일.
export function checkpointDue(rows,kind,date = new Date()) {
  const today = localDay(date);
  return (rows ?? []).filter(row => row.kind === kind && (row.next_on ? row.next_on <= today : kind === 'seek')).length;
}

// Sits inside one request: what the customer reads on their progress page, and when we look again.
export function mountRequestCheckpoint(container,api,kind,id,{onSaved} = {}) {
  const make = (tag,text = '',className = '') => Object.assign(document.createElement(tag),{textContent:text,className});
  const box = make('details','','admin-checkpoint'), form = make('form'), notice = make('p');
  const field = (label,input) => { const node = make('label',label); node.append(input); return node; };
  const result = make('select'), next = make('input'), save = make('button','확인 결과 저장','admin-primary');
  result.name = 'result'; result.required = true;
  next.name = 'next_on'; next.type = 'date'; next.required = true;
  save.type = 'submit';
  notice.setAttribute('role','status');
  result.append(new Option('골라 주세요',''),...Object.entries(CHECKPOINT_RESULTS[kind]).map(([code,line]) => new Option(line,code)));
  Object.assign(next,checkpointDateBounds(new Date()));
  form.append(make('p','손님이 보는 진행 상황에만 표시합니다. 메시지는 보내지 않습니다.'),field('확인 결과',result),field('다음 확인일',next),save);
  box.append(make('summary','확인 결과 남기기'),form,notice);
  box.hidden = true;
  container.append(box);
  api.rpc('pf_admin_request_checkpoint_queue').then(rows => {
    if (!Array.isArray(rows)) return;
    const row = rows.find(item => item.kind === kind && item.id === id);
    if (row?.result) { result.value = row.result; next.value = row.next_on ?? ''; }
    box.hidden = false;
  }).catch(() => {});
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (save.disabled) return;
    Object.assign(next,checkpointDateBounds(new Date()));
    if (!form.reportValidity()) return;
    save.disabled = true;
    notice.textContent = '저장하는 중입니다.';
    try {
      const saved = await api.rpc('pf_admin_request_checkpoint_save',{p_kind:kind,p_id:id,p_result:result.value,p_next_on:next.value});
      notice.textContent = saved === true ? '저장했습니다.' : '이미 끝난 요청이라 저장하지 않았습니다.';
      if (saved === true) onSaved?.();
    } catch (error) {
      notice.textContent = saveResultUnknown(error) ? '저장됐는지 확인하지 못했습니다. 다시 누르기 전에 요청을 다시 열어 확인해 주세요.'
        : '저장하지 못했습니다. 다시 눌러 주세요.';
    }
    finally { save.disabled = false; }
  });
}
