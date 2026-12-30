import {el,link} from './shared.mjs';
import {callPublicRpc} from './privateLink.mjs';
import {browseRepository,listingPrice,selectListings,transactionType} from './platformListings.mjs';
import {listingNumberLabel} from '../../js/utils/listingNumber.mjs';
import {dateLabel,similarHomes,visitSeekHref,visitWeeklyPrice,VISIT_REASONS,VISIT_STATES,VISIT_TIMES} from './visitModel.mjs';
import {visitChoices} from './visitChoices.mjs';
import {price} from './requestStatusModel.mjs';

export function renderVisitStatus(root,value,token) {
  const heading = el('h2','집 보기 진행 상황',{tabindex:'-1'});
  const conditions = () => link('조건 남기기',visitSeekHref(value),'button');
  const progress = el('ol',null,{class:'visit-progress'});
  progress.append(el('li',VISIT_STATES.new,value.status==='new' ? {'aria-current':'step'} : {}));
  if (value.status !== 'new') progress.append(el('li',VISIT_STATES[value.status],{'aria-current':'step'}));
  const displayPrice = value.transaction_type === '단기임대' ? visitWeeklyPrice(value) : price(value);
  root.replaceChildren(heading,el('p',[value.dong,value.transaction_type,displayPrice,value.listing_number && `매물번호 ${value.listing_number}`].filter(Boolean).join(', ')),progress);
  if (value.passed) root.append(el('p','보고 오셨어요? 계속 찾으시면 조건을 남겨 주세요.'),conditions());
  else if (value.status === 'confirmed') root.append(el('p',`${dateLabel(value.agreed_day)} ${VISIT_TIMES[value.agreed_time]}에 봬요. 정확한 시각과 만날 곳은 전화로 알려드려요.`));
  if (value.status === 'declined') root.append(el('p',VISIT_REASONS[value.reason]));
  if (!value.available) root.append(el('p','이 매물은 내려갔어요.'));
  if (value.status === 'declined' || !value.available) {
    const alternatives = el('section',null,{class:'status-listings'});
    root.append(alternatives);
    alternatives.append(conditions());
    void (async () => {
      const {getClient} = await import('./client.mjs');
      const {listings,verifications} = await browseRepository(getClient()).all();
      const matches = similarHomes(value,selectListings(listings,verifications));
      if (!matches.length) return;
      const list = el('ul');
      for (const row of matches) {
        const item = el('li');
        item.append(link([row.dong,transactionType(row),listingPrice(row),listingNumberLabel(row)].filter(Boolean).join(', '),`listing.html?id=${encodeURIComponent(row.id)}`));
        list.append(item);
      }
      alternatives.replaceChildren(el('h3','비슷한 집'),list);
    })().catch(() => {});
  }
  if (value.passed || value.status === 'cancelled') return heading;
  const actions = el('div',null,{class:'actions'}), message = el('p',null,{role:'alert',tabindex:'-1'});
  const cancel = el('button','취소할게요',{type:'button'});
  actions.append(cancel);root.append(actions,message);
  const editor = el('form',null,{class:'visit-form',hidden:''});
  root.append(editor);
  const payload = {p_token:token,p_revision:value.revision};
  let busy = false;
  async function change(action,dates = {p_days:null,p_times:null}) {
    if (busy) return;
    busy = true; message.textContent = '';
    try {
      const result = await callPublicRpc('pf_visit_status_change',{...payload,p_action:action,...dates});
      if (!validVisitStatus(result)) throw new Error('visit unavailable');
      renderVisitStatus(root,result,token).focus();
    } catch {message.textContent = '바꾸지 못했어요. 화면을 새로 열어 확인한 뒤 다시 시도해 주세요.';message.focus();}
    finally {busy = false;}
  }
  const confirm = el('div',null,{hidden:''});
  const yes = el('button','요청 취소하기',{type:'button'}), no = el('button','그대로 두기',{type:'button'});
  confirm.append(el('p','집 보기 요청을 취소할까요?'),yes,no);root.append(confirm);
  cancel.addEventListener('click',() => {
    editor.hidden = true;
    actions.querySelector('[aria-expanded]')?.setAttribute('aria-expanded','false');
    confirm.hidden = false;no.focus();
  });
  yes.addEventListener('click',() => change('cancel'));
  no.addEventListener('click',() => {confirm.hidden = true;cancel.focus();});
  if (value.available && value.reason !== 'traded') {
    const edit = el('button','날짜 다시 고르기',{type:'button','aria-expanded':'false'});
    const fields = el('div'), save = el('button','바꾼 날짜 남기기',{type:'submit'});
    editor.append(fields,save);actions.append(edit);
    let read;
    edit.addEventListener('click',() => {
      editor.hidden = !editor.hidden;confirm.hidden = true;
      edit.setAttribute('aria-expanded',String(!editor.hidden));
      if (!editor.hidden) {read = visitChoices(fields,value);fields.querySelector('input')?.focus();}
    });
    editor.addEventListener('submit',event => {
      event.preventDefault();const dates = read(message);if (dates) void change('reschedule',dates);
    });
  }
  return heading;
}

export function validVisitStatus(value) {
  return value?.kind === 'visit' && Object.hasOwn(VISIT_STATES,value.status) && Array.isArray(value.days) && Array.isArray(value.times);
}
