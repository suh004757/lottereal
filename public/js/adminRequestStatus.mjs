import {receiptStatusLink} from '../jamsilsari/js/requestStatusIntegration.mjs';

export async function canManageRequestStatus(api) {
  try { return await api.rpc('pf_request_status_enabled') === true; }
  catch { return false; }
}

export function requestStatusMenu(api,kind,id) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = '더보기';
  const issue = document.createElement('button');
  const revoke = document.createElement('button');
  issue.textContent = '진행 상황 링크 만들기';
  revoke.textContent = '진행 상황 링크 취소';
  for (const button of [issue,revoke]) {
    button.type = 'button';
    button.className = 'admin-btn admin-btn--ghost';
  }
  const output = document.createElement('input');
  output.type = 'text';
  output.readOnly = true;
  output.hidden = true;
  output.setAttribute('aria-label','복사할 진행 상황 링크');
  const message = document.createElement('p');
  message.setAttribute('role','status');
  const clear = () => { output.value = ''; output.hidden = true; message.textContent = ''; };
  details.addEventListener('toggle',()=>{ if (!details.open) clear(); });
  async function act(cancel) {
    if (!window.confirm(cancel ? '이 요청의 진행 상황 링크를 취소할까요?' : '새 링크를 만들면 전 링크는 쓸 수 없습니다. 만들까요?')) return;
    clear();
    issue.disabled = revoke.disabled = true;
    try {
      const result = await api.rpc(cancel ? 'pf_admin_request_status_cancel' : 'pf_admin_request_status_issue',{p_kind:kind,p_id:id});
      if (!details.open) return;
      if (cancel) { message.textContent = result ? '링크를 취소했습니다.' : '사용 중인 링크가 없습니다.'; return; }
      const url = receiptStatusLink(result?.token);
      if (!url) throw new Error('Request status link unavailable');
      output.value = url;
      output.hidden = false;
      output.focus();
      output.select();
      try {
        await navigator.clipboard.writeText(url);
        if (details.open) message.textContent = '링크를 복사했습니다. 이 링크를 가진 사람은 볼 수 있습니다.';
      } catch {
        if (details.open) message.textContent = '선택한 링크를 직접 복사해 주세요. 이 링크를 가진 사람은 볼 수 있습니다.';
      }
    } catch { if (details.open) message.textContent = '링크를 바꾸지 못했습니다. 요청이 삭제되었거나 확인 기간이 지났는지 확인해 주세요.'; }
    finally { issue.disabled = revoke.disabled = false; }
  }
  issue.addEventListener('click',()=>act(false));
  revoke.addEventListener('click',()=>act(true));
  details.append(summary,issue,revoke,output,message);
  return details;
}
