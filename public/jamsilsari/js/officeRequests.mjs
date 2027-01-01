import {el} from './shared.mjs';
import {roleTable,ROLE_SUMMARY} from '../../js/officeRoles.mjs';

export const LISTING_LABELS = {location:'소재지', area:'전용면적(㎡)', use:'용도', floor:'해당 층', floor_band:'손님에게 보이는 층', total_floors:'총층수', rooms:'방 수', baths:'욕실 수', direction:'방향', direction_basis:'방향 기준', approved_on:'사용승인일', move_in:'입주가능일', parking:'주차대수', parking_basis:'주차대수 기준', price:'매매가(만원)', deposit:'보증금(만원)', rent:'월 차임(만원)', fee:'관리비(만원)', fee_basis:'관리비 기준', fee_items:'관리비 내역', fee_includes:'관리비에 포함', fee_unitemized:'관리비 내역'};
const CLIENTS = {소유자:'집주인',임차인:'세입자',공동중개사무소:'집주인에게 의뢰받은 다른 중개사무소'};
export const RETURN_REASONS = ['가격을 다시 확인해 주세요','집주인 허락을 먼저 받아 주세요','주소나 면적이 달라요'];

function shown(key,value) {
  if (key === 'fee_unitemized') return value ? '알 수 없음' : '알고 있음';
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return Object.entries(value).map(([name,amount]) => `${name} ${amount}만원`).join(', ');
  return typeof value === 'number' ? value.toLocaleString('ko-KR') : String(value);
}
// Every value of a listing in the order people read it. An unknown key is shown under its own name rather than hidden.
export function listingFacts(listing) {
  const display = listing?.legal_display ?? {};
  const keys = [...Object.keys(LISTING_LABELS).filter(key => Object.hasOwn(display,key)),...Object.keys(display).filter(key => !Object.hasOwn(LISTING_LABELS,key))];
  return [['title','제목',listing?.title ?? ''],['transaction_type','거래형태',listing?.transaction_type ?? ''],
    ...keys.map(key => [key,LISTING_LABELS[key] ?? key,shown(key,display[key])]),
    ['co_brokerage','다른 사무소와 함께 중개',listing?.co_brokerage ? '가능' : '안 함'],
    ['photo_paths','사진',`${listing?.photo_paths?.length ?? 0}장`],
    ...(listing?.description ? [['description','설명',listing.description]] : [])];
}
export function listingChanges(before,after) {
  const old = new Map(listingFacts(before).map(([key,,value]) => [key,value]));
  const next = listingFacts(after), kept = new Set(next.map(([key]) => key));
  const changes = next.filter(([key,,value]) => old.get(key) !== value).map(([key,label,value]) => [label,old.get(key) ?? '없음',value]);
  for (const [key,label,value] of listingFacts(before)) if (!kept.has(key)) changes.push([label,value,'없음']);
  // The same number of photos can still be other photos.
  const paths = JSON.stringify([before?.photo_paths ?? [],after?.photo_paths ?? []]);
  if (old.get('photo_paths') === next.find(([key]) => key === 'photo_paths')[2] && JSON.stringify([before?.photo_paths ?? [],before?.photo_paths ?? []]) !== paths) changes.push(['사진','지금 사진','다른 사진']);
  return changes;
}
const day = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric'}).format(date);
};

function factList(facts) {
  const list = el('dl',null,{class:'office-facts'});
  for (const [,label,value] of facts) list.append(el('dt',label),el('dd',value));
  return list;
}
function changeList(changes) {
  const list = el('dl',null,{class:'office-facts'});
  for (const [label,before,after] of changes) {
    const value = el('dd');
    value.append(el('s',before),' → ',el('strong',after));
    list.append(el('dt',label),value);
  }
  return list;
}

// rows come from member_list_listing_requests; decide/withdraw/resend run the command and report into the given line.
export function officeRequests({rows,canApprove,controls,writingControls,decide,withdraw,resend}) {
  const section = el('section',null,{class:'office-requests','aria-labelledby':'office-requests-heading'});
  const waiting = rows.filter(row => row.status === 'waiting'), done = rows.filter(row => row.status !== 'waiting');
  const heading = el('h2',null,{id:'office-requests-heading'});
  let left = waiting.length;
  const title = () => {heading.textContent = canApprove ? `확인할 요청 ${left}건` : `승인 기다리는 요청 ${left}건`;};
  title(); section.append(heading);
  if (!waiting.length) section.append(el('p',canApprove ? '중개보조원이 매물을 적어 보내면 여기에 나와요.' : '매물을 적어 보내면 여기에서 승인됐는지 볼 수 있어요.',{class:'fine'}));
  const button = (label,attrs = {}) => {const node = el('button',label,{type:'button',class:'button',...attrs}); controls.push(node); return node;};

  function card(row) {
    const item = el('li'), head = el('p',null,{class:'office-title'}), result = el('p',null,{role:'status',tabindex:'-1'});
    const badge = el('span',row.status === 'waiting' ? '승인 기다림' : row.status === 'approved' ? '승인됨' : '돌아옴',{class:'badge'});
    head.append(el('strong',row.payload?.title || '제목 없음'),badge);
    const kind = row.listing_id ? '올라가 있는 매물 고치기' : '새 매물 올리기';
    item.append(head,el('p',`${kind}. ${row.mine ? '내가' : `${row.requested_name ?? '직원'} 님이`} ${day(row.requested_at)}에 보냈어요.`));
    const buttons = el('div',null,{class:'actions'});
    const closed = (text,mark) => {
      badge.textContent = mark; result.textContent = text; buttons.remove(); form?.remove(); left--; title(); result.focus();
    };
    let form = null;
    if (row.status !== 'waiting') {
      if (row.decided_name) item.append(el('p',`${row.decided_name} 님이 ${day(row.decided_at)}에 ${row.status === 'approved' ? '승인했어요.' : '돌려보냈어요.'}`));
      if (row.note) item.append(el('p',row.note,{class:'office-due'}));
      if (row.status === 'declined' && row.mine) {
        const again = button('고쳐서 다시 보내기'); writingControls.add(again); again.addEventListener('click',() => resend(row)); buttons.append(again);
      }
    } else {
      const changes = row.listing_id ? listingChanges(row.current_listing,row.payload) : null;
      if (changes) item.append(changes.length ? changeList(changes) : el('p','손님에게 보이는 내용은 그대로예요.'));
      const more = el('details'), basis = row.payload?.mandate_basis ?? {}, price = row.payload?.price_basis ?? {};
      more.open = !changes && canApprove;
      more.append(el('summary','보낸 내용 모두 보기'),factList([...listingFacts(row.payload),
        ['','누가 광고를 허락했나요',[CLIENTS[basis.client_role] ?? basis.client_role,basis.co_broker_office].filter(Boolean).join(', ')],
        ['','허락받은 날',basis.requested_on ?? ''],['','허락받은 범위',basis.scope ?? ''],
        ...(basis.floor_actual == null ? [] : [['','실제 층 (손님에게 안 보임)',String(basis.floor_actual)]]),
        ['','가격 확인',[price.kind,price.checked_on,price.note].filter(Boolean).join(', ')]]));
      item.append(more);
      if (row.stale) item.append(el('p','요청한 뒤에 매물이 바뀌거나 내려갔어요. 돌려보내고 다시 받아 주세요.',{class:'office-due'}));
      if (canApprove) {
        const approve = button(row.listing_id ? '승인하고 고치기' : '승인하고 올리기',{class:'button primary'}), back = button('돌려보내기');
        approve.disabled = row.stale;
        if (row.stale) controls.splice(controls.indexOf(approve),1);
        approve.addEventListener('click',() => {
          if (!window.confirm(row.listing_id ? '바뀐 내용을 확인했나요? 승인하면 손님 화면이 바로 바뀌어요.' : '내용을 확인했나요? 승인하면 내 이름으로 매물이 올라가요.')) return;
          decide(row,true,null,result,() => closed(row.listing_id ? '승인했어요. 손님 화면이 바뀌었어요.' : '승인했어요. 매물이 올라갔어요.','승인됨'));
        });
        form = el('form',null,{class:'panel form-stack',hidden:''});
        const label = el('label','무엇을 고치면 될까요?'), note = el('input',null,{name:'note',maxlength:'300',required:''});
        const quick = el('div',null,{class:'actions'}), send = button('이유와 함께 돌려보내기',{type:'submit'});
        for (const reason of RETURN_REASONS) {const pick = button(reason); pick.addEventListener('click',() => {note.value = reason; note.focus();}); quick.append(pick);}
        label.append(note); form.append(label,quick,send);
        back.setAttribute('aria-expanded','false');
        back.addEventListener('click',() => {form.hidden = !form.hidden; back.setAttribute('aria-expanded',String(!form.hidden)); if (!form.hidden) note.focus();});
        form.addEventListener('submit',event => {
          event.preventDefault();
          if (note.value.trim()) decide(row,false,note.value.trim(),result,() => closed('이유를 적어 돌려보냈어요.','돌려보냄'));
        });
        buttons.append(approve,back);
      } else {
        const cancel = button('요청 취소');
        cancel.addEventListener('click',() => {if (window.confirm('이 요청을 취소할까요?')) withdraw(row,result,() => closed('요청을 취소했어요.','취소함'));});
        buttons.append(cancel);
      }
    }
    if (buttons.childElementCount) item.append(buttons);
    if (form) item.append(form);
    item.append(result);
    return item;
  }
  const listOf = group => {const list = el('ul',null,{class:'office-ledger'}); list.append(...group.map(card)); return list;};
  if (waiting.length) section.append(listOf(waiting));
  if (done.length) {
    const past = el('details');
    // An assistant should not have to look for a request that came back.
    past.open = !canApprove && done.some(row => row.status === 'declined');
    past.append(el('summary',`최근 30일에 처리된 요청 ${done.length}건`),listOf(done)); section.append(past);
  }
  return section;
}

export function officePeople({rows,role,controls,remove}) {
  const section = el('details',null,{class:'office-people'}), list = el('ul',null,{class:'office-ledger'});
  section.append(el('summary',`우리 사무소 사람 ${rows.length}명과 할 수 있는 일`));
  for (const person of rows) {
    const item = el('li'), head = el('p',null,{class:'office-title'}), result = el('p',null,{role:'status',tabindex:'-1'});
    head.append(el('strong',person.display_name),el('span',person.role,{class:'badge'}));
    if (person.me) head.append('나');
    item.append(head,result);
    if (role === '대표' && !person.me && person.role !== '대표') {
      const control = el('button','내보내기',{type:'button',class:'button'}); controls.push(control);
      control.addEventListener('click',() => {
        if (window.confirm(`${person.display_name} 님을 내보낼까요? 바로 이 화면을 쓸 수 없게 돼요. 이 사람이 올린 매물은 그대로 남아요.`))
          remove(person,result,() => {control.remove(); result.textContent = '내보냈어요.'; result.focus();});
      });
      item.append(control);
    }
    list.append(item);
  }
  section.append(list,el('p','직원을 더하려면 롯데부동산(0507-1402-5055)에 이름과 역할을 알려 주세요. 초대 링크를 보내 드려요.'),roleTable());
  return section;
}
export function roleLine(role,name) {
  const line = el('p',null,{class:'office-role'});
  line.append(el('strong',`${name ? `${name} 님은 ` : ''}${role}${role === '대표' ? '예요' : '이에요'}. `),ROLE_SUMMARY[role]);
  return line;
}
