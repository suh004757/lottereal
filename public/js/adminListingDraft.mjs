const KEY = 'admin-new-listing-v1';
const AGE = 7 * 864e5;
const fields = ['title','address','city','district','transactionType','price','deposit','monthlyRent','area','use','floor','floor_band','total_floors','rooms','baths','parking','parking_basis','direction','direction_basis','approved_on','move_in_mode','move_in_date','fee','fee_basis'];

export function draftFields(values) {
  return Object.fromEntries(fields.filter(key => typeof values?.[key] === 'string' && values[key].length <= 300).map(key => [key, values[key]]));
}

export function listingDraftStorage(storage = () => localStorage, now = Date.now) {
  const clear = () => { try { storage().removeItem(KEY); } catch {} };
  return {clear, read() {
    try {
      const draft = JSON.parse(storage().getItem(KEY));
      if (draft && Number.isFinite(draft.time) && draft.time <= now() && now() - draft.time < AGE) {
        return {values:draftFields(draft.values), step:Math.min(4,Math.max(0,Number.isInteger(draft.step) ? draft.step : 0)), channel:['lotte','jamsilsari'].includes(draft.channel) ? draft.channel : ''};
      }
      clear();
    } catch { clear(); }
    return null;
  }, write(values, step, channel) {
    try {storage().setItem(KEY,JSON.stringify({values:draftFields(values),step,channel,time:now()}));} catch {}
  }};
}

export function mountListingDraft(form, {getStep,getChannel,restore}) {
  const store = listingDraftStorage();
  const prompt = form.querySelector('[data-listing-draft]');
  let enabled = false, offered = null;
  const save = () => {
    if (!enabled || offered || form.dataset.saved || form.dataset.saving) return;
    const values = draftFields(Object.fromEntries(new FormData(form)));
    if (['title','address','transactionType','price','deposit','area'].some(key => values[key])) store.write(values,getStep(),getChannel());
  };
  form.addEventListener('input', save);
  form.addEventListener('change', save);
  form.addEventListener('listingstep', save);
  prompt.querySelector('[data-draft-resume]').onclick = () => {
    const draft = offered;
    offered = null;
    prompt.hidden = true;
    if (draft) restore(draft);
  };
  prompt.querySelector('[data-draft-new]').onclick = () => {
    offered = null;
    prompt.hidden = true;
    store.clear();
    form.elements.namedItem('pasteText').focus();
  };
  return {save, open(track) {
    enabled = track;
    offered = track ? store.read() : null;
    prompt.hidden = !offered;
  }, close() {enabled = false; offered = null; prompt.hidden = true;}, clear() {store.clear();}};
}
