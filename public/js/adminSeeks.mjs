import {seekSummary} from '../jamsilsari/js/seekModel.mjs';
import {canManageRequestStatus,requestStatusMenu} from './adminRequestStatus.mjs';
import {SEEK_STATUSES as STATUSES, showSeekListingMatches} from './adminSeekMatchView.mjs';

function node(tag,text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
export function mountAdminSeeks(root,api,{loadListings,loadFacts,onChanged} = {}) {
  const filter = node('select');
  for (const [value,label] of Object.entries({'':'전체',...STATUSES})) filter.add(new Option(label,value));
  const filterField = node('label'); filterField.className = 'joint-ledger__field'; filterField.append(node('span','진행 상태로 보기'),filter);
  const filters = node('div'); filters.className = 'admin-listing-filters joint-ledger__filters'; filters.append(filterField);
  const message = node('p');message.setAttribute('role','status');
  const results = node('ul'); results.className = 'admin-listing-cards joint-ledger__list';
  const pager = node('div'); pager.className = 'joint-ledger__form-actions';
  const prev = node('button','이전'), next = node('button','다음');
  prev.type = next.type = 'button';
  prev.className = next.className = 'admin-btn admin-btn--ghost';
  pager.append(prev,next);
  root.append(filters,message,results,pager);
  let page = 0, requestId = null, revision = 0;
  async function load() {
    const token = ++revision;
    prev.disabled = next.disabled = true;
    results.replaceChildren();message.textContent = '불러오는 중…';
    try {
      const [rows, statusLinks] = await Promise.all([
        api.rpc('pf_admin_list_seeks',{p_status:requestId ? null : filter.value || null,p_offset:page*50,p_id:requestId}),
        canManageRequestStatus(api),
      ]);
      if (token !== revision) return;
      message.textContent = rows.length ? '' : '해당하는 접수가 없습니다.';
      pager.hidden = page === 0 && rows.length < 50;prev.disabled = page === 0;next.disabled = !!requestId || rows.length < 50;
      let listings;
      for (const row of rows) {
        const card = node('li'); card.className = 'joint-ledger__card';
        const summary = seekSummary(row);
        const willing = Boolean(row.publication_consent_version);
        const visible = row.approved_at && !row.removed_at && row.status !== 'done' && Date.now()-Date.parse(row.approved_at) <= 30*86400000;
        const publicState = !willing ? '공개 원하지 않음' : row.removed_at ? '내림' : visible ? '사이트에 보이는 중' : row.approved_at ? '30일 지나 사라짐' : '공개 원함, 아직 안 올림';
        const main = node('div'); main.className = 'joint-ledger__summary';
        const flags = node('div'); flags.className = 'joint-ledger__flags';
        const badge = node('span',publicState);
        badge.className = `joint-ledger__badge${visible ? '' : willing && !row.removed_at && !row.approved_at ? ' joint-ledger__badge--warning' : ' joint-ledger__badge--muted'}`;
        flags.append(badge);
        if (row.ended_by_self) {
          const ended = node('span','본인이 종료함');
          ended.className = 'joint-ledger__badge joint-ledger__badge--muted';
          flags.append(ended);
        }
        const phone = node('a',row.phone); phone.href = `tel:${row.phone}`;
        const contact = node('p'); contact.append(phone,`${row.name ? `, ${row.name}` : ''}, ${new Date(row.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'})} 접수`);
        main.append(flags,node('h2',`${summary.type} ${summary.places}`),node('p',summary.price));
        if (summary.details) main.append(node('p',summary.details));
        main.append(contact);
        if (loadListings) {
          const matches = node('div'); matches.className = 'admin-seek-match';
          main.append(matches);
          if (row.status === 'done') matches.append(node('p','맞는 매물 없음'));
          else {
            matches.textContent = '매물 확인 중…';
            listings ??= loadListings();
            listings.then(items => {
              if (token === revision) showSeekListingMatches(matches,row,items,loadFacts);
            }).catch(() => {if (token === revision) matches.textContent = '맞는 매물을 확인하지 못했습니다.';});
          }
        }
        const actions = node('div'); actions.className = 'joint-ledger__actions';
        const change = node('select');
        for (const [value,label] of Object.entries(STATUSES)) change.add(new Option(label,value,false,row.status===value));
        const changeField = node('label'); changeField.className = 'joint-ledger__field'; changeField.append(node('span','진행 상태'),change);
        async function update(action) {
          for (const control of card.querySelectorAll('select, button')) control.disabled = true;
          try {await api.rpc('pf_admin_update_seek',{p_id:row.id,p_action:action});onChanged?.();await load();}
          catch {message.textContent = '변경하지 못했습니다. 다시 시도해 주세요.';change.value = row.status;for (const control of card.querySelectorAll('select, button')) control.disabled = false;}
        }
        change.addEventListener('change',()=>{
          if (change.value === 'done' && willing && !row.removed_at && !window.confirm('끝남으로 바꾸면 사이트에서 내려가고 다시 올릴 수 없습니다. 바꿀까요?')) {change.value = row.status;return;}
          update(change.value);
        });
        actions.append(changeField);
        if (willing && !row.removed_at && row.status !== 'done') {
          if (!row.approved_at) {
            const publish = node('button','사이트에 올리기');publish.type='button';publish.className='admin-primary';
            publish.addEventListener('click',()=>update('publish'));actions.append(publish);
          }
          const remove = node('button',row.approved_at ? '내리기' : '올리지 않기');remove.type='button';remove.className='admin-btn admin-btn--ghost';
          remove.addEventListener('click',()=>{if (window.confirm('이 조건은 다시 올릴 수 없게 됩니다. 계속할까요?')) update('remove');});actions.append(remove);
        }
        if (statusLinks) actions.append(requestStatusMenu(api,'seek',row.id));
        card.append(main,actions);
        results.append(card);
      }
    } catch {if (token === revision) message.textContent = '접수 목록을 불러오지 못했습니다.';}
  }
  filter.addEventListener('change',()=>{requestId=null;page=0;load();});
  prev.addEventListener('click',()=>{page--;load();});next.addEventListener('click',()=>{page++;load();});
  return {activate(id, status = '') {requestId=id || null;filter.value=status;page=0;load();}};
}
