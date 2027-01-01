import {CHECKPOINT_RESULTS} from '../jamsilsari/js/requestCheckpoint.mjs';
import {adminDeepLink} from './adminDeepLinks.mjs';

const localDay = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short'}).format(date);
export function checkpointDateBounds(date) {
  const min = localDay(date);
  const limit = new Date(`${min}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate()+30);
  return {min,max:limit.toISOString().slice(0,10)};
}

export function mountAdminRequestCheckpoint(root,api) {
  const form = root.querySelector('form'), request = form.elements.request;
  const result = form.elements.result, next = form.elements.next_on;
  const open = root.querySelector('a'), notice = root.querySelector('[role=status]');
  const reload = root.querySelector('[data-checkpoint-reload]'), save = form.querySelector('button');
  let rows = [], busy = false;
  const selected = () => rows.find(row => `${row.kind}:${row.id}` === request.value);
  function paint() {
    const row = selected();
    const choices = Object.hasOwn(CHECKPOINT_RESULTS,row?.kind) ? CHECKPOINT_RESULTS[row.kind] : {};
    result.replaceChildren(new Option('골라 주세요',''),...Object.entries(choices).map(([code,line]) => new Option(line,code)));
    result.value = Object.hasOwn(choices,row?.result) ? row.result : '';
    Object.assign(next,checkpointDateBounds(new Date()));
    next.setCustomValidity('');
    next.value = row?.next_on ?? '';
    save.disabled = result.disabled = next.disabled = !row;
    open.hidden = !row;
    if (row) open.href = adminDeepLink(row.kind === 'seek' ? 'seek-request' : 'listing-request',row.id);
    else open.removeAttribute('href');
  }
  async function load(message = '') {
    if (busy) return;
    busy = reload.disabled = true;
    const previous = request.value;
    try {
      const data = await api.rpc('pf_admin_request_checkpoint_queue');
      // Nothing to follow up: 오늘 할 일 stays free of an empty box.
      root.hidden = !Array.isArray(data) || (!data.length && !message);
      if (root.hidden) return;
      rows = data;
      root.querySelector('[data-checkpoint-limit]').hidden = rows.length < 25;
      request.replaceChildren(new Option('골라 주세요',''),...rows.map(row => {
        const when = new Date(row.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
        return new Option(`${row.kind === 'seek' ? '집 구해요' : '집 내놓기'} · ${row.place || '동 미입력'} · ${row.transaction_type} · ${when}`,`${row.kind}:${row.id}`);
      }));
      if ([...request.options].some(option => option.value === previous)) request.value = previous;
      form.hidden = !rows.length;
      notice.textContent = message;
      paint();
    } catch { if (!root.hidden) notice.textContent = '목록을 불러오지 못했습니다. 다시 확인해 주세요.'; }
    finally {busy = reload.disabled = false;}
  }
  reload.addEventListener('click',() => load());
  request.addEventListener('change',() => {notice.textContent = '';paint();});
  function validateDate() {
    Object.assign(next,checkpointDateBounds(new Date()));
    const message = next.validity.rangeOverflow ? `다음 확인일을 ${next.max}까지로 골라 주세요. (오늘부터 30일 이내)` :
      next.validity.rangeUnderflow ? '다음 확인일을 오늘 이후로 골라 주세요.' : '';
    next.setCustomValidity(message);
    return message;
  }
  next.addEventListener('input',() => {notice.textContent = validateDate();});
  next.addEventListener('invalid',() => {const message = validateDate();if (message) notice.textContent = message;});
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const row = selected();
    if (!row || busy) return;
    validateDate();
    if (!form.reportValidity()) return;
    busy = save.disabled = request.disabled = true;
    let message;
    try {
      const ok = await api.rpc('pf_admin_request_checkpoint_save',{p_kind:row.kind,p_id:row.id,p_result:result.value,p_next_on:next.value});
      message = ok === true ? '저장했습니다. 진행 상황 화면에만 표시됩니다.' : '이미 끝났거나 목록에서 빠진 요청입니다.';
    } catch { notice.textContent = '저장 여부를 확인하지 못했습니다. 다시 보내기 전에 목록을 새로 불러오세요.'; }
    finally {busy = save.disabled = request.disabled = false;}
    if (message) await load(message);
  });
  return load;
}
