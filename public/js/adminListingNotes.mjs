// Notes between 롯데부동산 staff, one list per listing. They are read and written only through admin calls.
const when = value => new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(value));
const writer = note => note.mine ? '나' : note.by || '다른 직원';
const node = (tag,text = '',className = '') => Object.assign(document.createElement(tag),{textContent:text,className});

export function notesByListing(rows) {
  const map = new Map();
  for (const note of Array.isArray(rows) ? rows : []) map.set(note.listing_id,[...(map.get(note.listing_id) ?? []),note]);
  return map;
}
export function noteLine(notes = []) {
  if (!notes.length) return '메모 남기기';
  const first = notes[0].body.replace(/\s+/g,' ');
  return `메모: ${first.length > 60 ? `${first.slice(0,60)}…` : first}${notes.length > 1 ? ` (외 ${notes.length - 1}개)` : ''}`;
}

export function mountListingNotes({rpc}) {
  let byListing = null, loading = null, needsRefresh = false;
  const lines = new Map();
  const paint = () => lines.forEach((button,id) => {
    button.hidden = !byListing;
    if (byListing) button.textContent = noteLine(byListing.get(id));
  });
  async function load() {
    loading ??= rpc('pf_admin_listing_notes').then(rows => {byListing = notesByListing(rows); needsRefresh = false; paint();}).finally(() => {loading = null;});
    return loading;
  }
  const dialog = node('dialog','','admin-portal admin-notes');
  dialog.setAttribute('aria-labelledby','admin-notes-title');
  const title = node('h2','우리끼리 메모'); title.id = 'admin-notes-title';
  const close = node('button','닫기','admin-btn admin-btn--ghost'); close.type = 'button'; close.addEventListener('click',() => dialog.close());
  const bar = node('header','','admin-portal-bar'); bar.append(title,close);
  const place = node('p'), status = node('p','','admin-portal-status'), list = node('ul','','admin-notes-list');
  status.setAttribute('role','status');
  const form = node('form'), label = node('label','새 메모'), field = node('textarea'), save = node('button','메모 저장','admin-primary');
  field.maxLength = 500; field.rows = 3; field.required = true; field.placeholder = '예: 열쇠는 사무실에 있음. 오후 7시 이후 방문 가능';
  save.type = 'submit'; label.append(field);
  form.append(label,node('p','롯데부동산 관리자만 봅니다. 손님 화면과 광고 글에는 나오지 않습니다.'),save);
  const empty = node('p','아직 메모가 없습니다.');
  dialog.append(bar,place,status,form,empty,list); document.body.append(dialog);
  let open = null, pending = false;
  const uncertain = new Map();
  dialog.addEventListener('cancel',event => { if (pending) event.preventDefault(); });
  const draw = () => {
    const notes = needsRefresh ? [] : byListing?.get(open) ?? [];
    empty.hidden = needsRefresh || notes.length > 0;
    list.replaceChildren(...notes.map(note => {
      const row = node('li'), hide = node('button','지우기','admin-btn admin-btn--ghost');
      hide.type = 'button';
      hide.addEventListener('click',async () => {
        if (pending) return;
        if (!window.confirm('이 메모를 목록에서 지울까요?')) return;
        await run(hide,() => rpc('pf_admin_listing_note_hide',{p_note:note.id}),'처리하는 중입니다.','메모를 지웠습니다.',
          {matches:rows => !rows.some(row => row.id === note.id)});
      });
      row.append(node('p',note.body,'admin-notes-body'),node('p',`${writer(note)}, ${when(note.at)}`),hide);
      return row;
    }));
  };
  const retryMessage = '처리하지 못했습니다. 쓴 글은 그대로 있습니다. 잠시 후 다시 눌러 주세요.';
  const unknownMessage = '처리됐는지 확인하지 못했습니다. 쓴 글은 그대로 있습니다. 잠시 후 다시 눌러 주세요.';
  async function reload() {
    if (loading) await loading.catch(() => {});
    await load();
  }
  async function run(button,work,working,done,{matches,onSaved,key,found = done}) {
    pending = button.disabled = save.disabled = close.disabled = field.readOnly = true;
    status.textContent = working;
    try {
      // The last try may have been saved without an answer: look first, and send again only if it is not there.
      if (uncertain.has(key)) {
        try { await reload(); } catch { status.textContent = unknownMessage; return; }
        const saved = uncertain.get(key)(byListing?.get(open) ?? []);
        uncertain.delete(key);
        if (saved) { onSaved?.(); status.textContent = found; draw(); return; }
      }
      try { await work(); }
      catch (error) {
        if (/^(22|23|42)[0-9A-Z]{3}$/.test(error?.code ?? '')) { status.textContent = retryMessage; return; }
        try { await reload(); }
        catch { if (key) uncertain.set(key,matches); status.textContent = unknownMessage; return; }
        const saved = matches(byListing?.get(open) ?? []);
        if (saved) onSaved?.();
        status.textContent = saved ? found : retryMessage;
        draw();
        return;
      }
      onSaved?.();
      try { await reload(); status.textContent = done; }
      catch { needsRefresh = true; status.textContent = `${done} 목록을 불러오지 못했습니다. 닫고 다시 열어 확인해 주세요.`; }
      draw();
    } finally { pending = button.disabled = save.disabled = close.disabled = field.readOnly = false; }
  }
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (pending) return;
    const body = field.value.trim();
    if (!body) { status.textContent = '메모를 적어 주세요.'; field.focus(); return; }
    const key = `${open}/${body}`;
    const before = new Set((byListing?.get(open) ?? []).map(row => row.id));
    await run(save,() => rpc('pf_admin_listing_note_add',{p_listing:open,p_body:body}),
      '메모를 저장하는 중입니다.','메모를 저장했습니다.',{
        key, found:'같은 메모가 목록에 있습니다. 다시 저장하지 않았습니다.',onSaved:() => { field.value = ''; },
        matches:rows => rows.some(row => !before.has(row.id) && row.mine && row.body === body),
      });
  });
  return {
    async refresh() { lines.clear(); await load().catch(() => {}); },
    button(item) {
      const button = node('button','','admin-listing-note');
      button.type = 'button'; lines.set(item.id,button); paint();
      button.addEventListener('click',async () => {
        if (open !== item.id) field.value = '';
        open = item.id; place.textContent = item.title || '이름 없는 매물'; status.textContent = ''; draw(); dialog.showModal(); field.focus();
        if (needsRefresh) {
          status.textContent = '메모를 불러오는 중입니다.';
          const current = () => dialog.open && open === item.id && !pending;
          try { await load(); if (current()) { draw(); status.textContent = ''; } }
          catch { if (current()) status.textContent = '목록을 불러오지 못했습니다. 닫고 다시 열어 확인해 주세요.'; }
        }
      });
      return button;
    },
  };
}
