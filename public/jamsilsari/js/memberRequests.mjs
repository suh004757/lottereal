import {el,link,hasSession,sessionUser,requireResult} from './shared.mjs';
import {PRIVATE_TOKEN} from './privateLink.mjs';
import {LABELS,TYPES,listingHref,price,validStatus} from './requestStatusModel.mjs';

// The link itself proves the request is theirs; the account keeps the connection, never the token.
// `owner` is the account that was shown when the person agreed; anyone else signed in by now gets nothing.
export async function saveToAccount(token,owner = sessionUser()) {
  if (!PRIVATE_TOKEN.test(token || '') || !owner) return false;
  try {
    const {getClient,officeInviteClient} = await import('./client.mjs');
    const {session} = await requireResult(getClient(true).auth.getSession());
    if (session?.user?.id !== owner) return false;
    return await requireResult(officeInviteClient(session.access_token).rpc('member_save_request',{p_token:token})) === true;
  }
  catch {return false;} // The receipt link still works.
}
export function accountNotice() {
  return hasSession() ? el('p','로그인 중이라 이 접수가 내 계정에 연결돼요. 진행 상황을 내 계정에서 볼 수 있어요. 연결을 원하지 않으면 로그아웃하고 보내 주세요.',{class:'step-help'}) : '';
}
export async function appendAccountReceipt(receipt,token,owner) {
  if (!await saveToAccount(token,owner)) return;
  const note = el('p','내 계정에도 저장했어요. ',{role:'status'});
  note.append(link('내 계정에서 보기','me.html#account'));receipt.append(note);
}
export function requestCard(value,forget) {
  const item = el('li',null,{class:'my-request'}), history = value.history[0];
  const kind = value.kind === 'owner' ? '집 내놓기' : '집 구해요';
  item.append(el('p',kind,{class:'my-request-kind'}),
    el('h3',`${value.places.join(', ') || '요청한 집'} ${TYPES[value.transaction_type] || value.transaction_type}`),
    el('p',`${value.kind === 'owner' ? '희망 금액' : '예산'} ${price(value)}`),
    el('p',value.ended_by_self ? '요청을 끝냈어요' : LABELS[value.kind][value.status],{class:'my-request-status'}));
  if (history?.date) item.append(el('small',`${history.date.replaceAll('-','.')} 접수`));
  if (value.listings.length) {
    const list = el('ul');
    list.append(...value.listings.map(listing => {const row = el('li');row.append(link(listing.title || '매물 보기',listingHref(listing)));return row;}));
    item.append(el('p',value.kind === 'owner' ? '올라간 매물' : '소개해 드린 매물'),list);
  }
  const remove = el('button','내 계정에서 빼기',{type:'button'});
  remove.addEventListener('click',async () => {
    if (!window.confirm('이 요청을 내 계정에서 뺄까요? 접수는 취소되지 않고, 진행 상황 링크는 계속 쓸 수 있어요.')) return;
    remove.disabled = true;
    try {await forget(value.link_id);item.remove();}
    catch {remove.disabled = false;remove.textContent = '빼지 못했어요. 다시 누르기';}
  });
  item.append(remove);
  return item;
}
export async function showMyRequests(target,client) {
  target.replaceChildren(el('h2','내가 맡긴 집과 찾는 집'));
  const status = el('p','불러오는 중입니다.',{role:'status'});target.append(status);
  try {
    const rows = await requireResult(client.rpc('member_my_requests'));
    if (!Array.isArray(rows)) throw new Error('Request list unavailable');
    const visible = rows.filter(validStatus);
    if (!visible.length) {
      const actions = el('div',null,{class:'actions'});
      actions.append(link('집 내놓기','request.html','button'),link('집 구해요','seek.html','button'));
      status.textContent = '로그인한 채로 집을 내놓거나 찾는 조건을 남기면 여기에서 진행 상황을 볼 수 있어요. 전에 남긴 요청은 받으신 진행 상황 링크를 열어 내 계정에 저장해 주세요.';
      target.append(actions);return;
    }
    const list = el('ul',null,{class:'my-requests'});list.append(...visible.map(value => requestCard(value,async id => {
      if (await requireResult(client.rpc('member_forget_request',{p_link:id})) !== true) throw new Error('Not removed');
    })));
    status.textContent = '내용을 바꾸거나 취소하려면 0507-1402-5055로 전화해 주세요.';
    status.before(list);
  } catch {status.textContent = '맡긴 요청을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.';}
}
