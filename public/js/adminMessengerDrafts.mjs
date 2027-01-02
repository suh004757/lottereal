// Listings staff sent to the Telegram bot. They wait here until someone opens one in the normal listing form and posts it.
import {saveResultUnknown} from './adminBoard.mjs';
const when = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(value));
const node = (tag,text = '',className = '') => Object.assign(document.createElement(tag),{textContent:text,className});
const MAX_PHOTOS = 10;

export async function draftPhotoFiles(paths,download) {
  const results = await Promise.allSettled(paths.slice(0,MAX_PHOTOS).map(async (path,index) => new File([await download(path)],`telegram-${index + 1}.jpg`,{type:'image/jpeg'})));
  return {files:results.filter(r => r.status === 'fulfilled').map(r => r.value),failed:results.filter(r => r.status === 'rejected').length,left:Math.max(0,paths.length - MAX_PHOTOS)};
}

export function mountMessengerDrafts(root,{rpc,download,onOpen,onChanged}) {
  let rows = [], urls = [], turn = 0;
  const dropping = new Set(), unconfirmed = new Set();
  const title = node('h2','텔레그램으로 보낸 매물'), status = node('p'), list = node('ul','','messenger-drafts');
  status.setAttribute('role','status');
  root.replaceChildren(title,status,list);
  const thumb = async (path,holder,mine) => {
    const blob = await download(path).catch(() => null);
    if (!blob || mine !== turn) return;
    const url = URL.createObjectURL(blob); urls.push(url);
    holder.append(Object.assign(node('img'),{src:url,alt:'',loading:'lazy'}));
  };
  function draw() {
    const mine = ++turn;
    urls.forEach(url => URL.revokeObjectURL(url)); urls = [];
    root.hidden = !rows.length;
    list.replaceChildren(...rows.map(row => {
      const item = node('li'), photos = node('div','','messenger-drafts__photos'), bar = node('div','','messenger-drafts__bar');
      const text = row.texts_list.join('\n');
      const open = node('button','이 내용으로 매물 쓰기','admin-primary'), drop = node('button','목록에서 빼기','admin-btn admin-btn--ghost');
      open.type = drop.type = 'button';
      open.addEventListener('click',async () => {
        open.disabled = true; status.textContent = '사진과 글을 옮기는 중입니다.';
        try { await onOpen(row,text); status.textContent = ''; }
        catch { status.textContent = '매물 쓰는 화면을 열지 못했습니다. 잠시 후 다시 눌러 주세요.'; }
        open.disabled = false;
      });
      drop.addEventListener('click',async () => {
        if (dropping.has(row.id)) return;
        if (!window.confirm(`텔레그램 매물 ${row.number}번을 목록에서 뺄까요? 보낸 사진과 글의 기록은 남습니다.`)) return;
        const current = () => drop.isConnected && mine === turn;
        const say = words => {if (current()) status.textContent = words;};
        const unknown = '목록에서 빠졌는지 확인하지 못했습니다. 다시 누르면 목록부터 확인합니다.';
        const failed = '목록에서 빼지 못했습니다. 다시 눌러 주세요.';
        const complete = found => {
          unconfirmed.delete(row.id);
          if (!list.isConnected) return;
          status.textContent = `${row.number}번을 뺐습니다.`;
          applyRows(found);
        };
        async function check() {
          const found = await readRows().catch(() => null);
          if (!found) {say(unknown); return null;}
          if (!found.some(entry => entry.id === row.id)) {complete(found); return null;}
          return found;
        }
        dropping.add(row.id);
        drop.disabled = true;
        try {
          if (unconfirmed.has(row.id) && !await check()) return;
          if (!current()) return;
          let changed;
          try {changed = await rpc('pf_admin_messenger_draft_done',{p_draft:row.id,p_listing:null});}
          catch (error) {if (!saveResultUnknown(error)) {say(failed); return;}}
          if (changed === true) {complete(rows.filter(entry => entry.id !== row.id)); return;}
          unconfirmed.add(row.id);
          if (await check()) say(unknown);
        } finally {dropping.delete(row.id); drop.disabled = false;}
      });
      row.paths.slice(0,4).forEach(path => void thumb(path,photos,mine));
      bar.append(open,drop);
      item.append(node('strong',`${row.number}번, ${row.mine ? '내가' : row.by || '다른 직원이'} ${row.mine || !row.by ? '보냄' : '님이 보냄'}`),
        node('p',`${when(row.at)}, 사진 ${row.photos}장${Number(row.missed) ? `, 저장하지 못한 사진 ${row.missed}장` : ''}`),
        photos,node('p',text || '설명 글 없이 사진만 보냈습니다.','messenger-drafts__text'),bar);
      return item;
    }));
  }
  async function readRows() {
    const found = await rpc('pf_admin_messenger_drafts');
    if (!Array.isArray(found)) throw new Error('Unknown draft list');
    return found;
  }
  function applyRows(found) {
    rows = found; draw(); onChanged?.();
  }
  async function refresh() {
    const found = await readRows().catch(() => null);
    if (found && list.isConnected) applyRows(found);
  }
  return {refresh,count:() => rows.length,
    async markUsed(id,listingId) { await rpc('pf_admin_messenger_draft_done',{p_draft:id,p_listing:listingId}); await refresh(); }};
}
