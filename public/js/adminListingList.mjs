import {formatManwonAmount} from './utils/propertyPrice.mjs';
const DAY = 86400000;

export const LISTING_TABS = Object.freeze([
  {key:'public', label:'공개 중'},
  {key:'due', label:'확인할 때 됐어요'},
  {key:'closed', label:'거래 완료'},
  {key:'deleted', label:'삭제함'},
]);

export function verificationAgeDays(listing, now = Date.now()) {
  const timestamp = Date.parse(listing?.last_verified_at || '');
  return Number.isFinite(timestamp) ? Math.max(0, Math.floor((now - timestamp) / DAY)) : null;
}

export function listingTab(listing, now = Date.now()) {
  if (listing?.admin_deleted_at) return 'deleted';
  if (listing?.closed_at) return 'closed';
  const age = verificationAgeDays(listing, now);
  return age === null || age >= 30 ? 'due' : 'public';
}

export function listingTabCounts(rows, now = Date.now()) {
  const counts = {public:0,due:0,closed:0,deleted:0};
  for (const row of rows || []) counts[listingTab(row, now)] += 1;
  return counts;
}

export function filterListingTab(rows, tab = 'public', now = Date.now()) {
  return (rows || []).filter(row => listingTab(row, now) === tab);
}

export function listingSearchText(listing = {}) {
  return [listing.title, listing.address, listing.complex_name, listing.complex, listing.district]
    .filter(Boolean).join(' ').toLocaleLowerCase('ko-KR');
}

export function listingPhoto(listing = {}) {
  const images = Array.isArray(listing.images) ? listing.images.filter(value => typeof value === 'string' && value.trim()) : [];
  return {src:images[0] || '', count:images.length, label:images.length ? `사진 ${images.length}장` : '사진 없음'};
}

export function listingFacts(listing = {}) {
  const area = Number(listing.area ?? listing.exclusive_area);
  const floor = listing.floor ?? listing.floor_band;
  return [Number.isFinite(area) && area > 0 ? `전용 ${area}㎡` : '', floor !== undefined && floor !== null && String(floor) !== '' ? `${floor}층` : '']
    .filter(Boolean).join(', ');
}

export function listingPriceIssue(listing = {}) {
  const type = listing.property_type || listing.transactionType || '';
  const number = value => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null;
  if (type === '월세') {
    const deposit = number(listing.deposit);
    const rent = number(listing.monthly_rent ?? listing.monthlyRent ?? listing.price);
    return deposit === null || rent === null ? '가격 확인 필요' : rent <= 0 ? '월세가 0원입니다' : '';
  }
  const price = number(listing.price);
  return price === null ? '가격 확인 필요' : price <= 0 ? '가격이 0원입니다' : '';
}

export function applicablePriceFields(listing = {}) {
  const type = listing.property_type || listing.transactionType || '';
  if (type === '월세') return [
    {name:'deposit',label:'보증금',value:listing.deposit ?? ''},
    {name:'monthlyRent',label:'월세',value:listing.monthly_rent ?? listing.monthlyRent ?? listing.price ?? ''},
  ];
  if (type === '매매') return [{name:'price',label:'매매가',value:listing.price ?? ''}];
  if (type === '전세') return [{name:'price',label:'전세금',value:listing.price ?? ''}];
  if (type === '단기임대') return [
    {name:'price',label:'이용료',value:listing.price ?? ''},
    {name:'deposit',label:'보증금',value:listing.deposit ?? ''},
    {name:'monthlyRent',label:'월 이용료',value:listing.monthly_rent ?? listing.monthlyRent ?? ''},
  ];
  return [{name:'price',label:'가격',value:listing.price ?? ''}];
}

const COPY_FIELDS = Object.freeze([
  'title','description','property_type','address','city','district','latitude','longitude',
  'price','deposit','monthly_rent','currency','area','exclusive_area','floor','floor_band',
]);

export function listingCopyDraft(listing = {}) {
  const draft = {};
  for (const field of COPY_FIELDS) if (listing[field] !== undefined && listing[field] !== null) draft[field] = listing[field];
  draft.title = draft.title ? `${draft.title} 복사본` : '';
  return draft;
}

export function bindListingMenus(root, doc = document) {
  if (!root) return () => {};
  const closeExcept = keep => root.querySelectorAll('details[data-listing-menu][open]').forEach(menu => {
    if (menu !== keep) menu.open = false;
  });
  const onToggle = event => {
    const menu = event.target.closest?.('details[data-listing-menu]');
    if (menu?.open) closeExcept(menu);
  };
  const onPointer = event => { if (!event.target.closest?.('details[data-listing-menu]')) closeExcept(); };
  const onKey = event => {
    if (event.key !== 'Escape') return;
    const open = root.querySelector('details[data-listing-menu][open]');
    if (!open) return;
    open.open = false;
    open.querySelector('summary')?.focus();
  };
  root.addEventListener('toggle', onToggle, true);
  doc.addEventListener('pointerdown', onPointer);
  doc.addEventListener('keydown', onKey);
  return () => {
    root.removeEventListener('toggle', onToggle, true);
    doc.removeEventListener('pointerdown', onPointer);
    doc.removeEventListener('keydown', onKey);
  };
}

export function openPriceDialog(listing, {document:doc = document, onContinue, onSave} = {}) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'admin-listing-price-dialog';
  dialog.setAttribute('aria-labelledby','quick-price-title');
  const title = doc.createElement('h2');
  title.id = 'quick-price-title';
  title.textContent = '가격 바꾸기';
  const current = doc.createElement('p');
  current.className = 'admin-meta';
  current.textContent = `현재 가격: ${applicablePriceFields(listing).map(field => `${field.label} ${field.value === '' ? '미입력' : formatManwonAmount(field.value) || '0원'}`).join(', ')}`;
  const form = doc.createElement('form');
  form.method = 'dialog';
  for (const field of applicablePriceFields(listing)) {
    const label = doc.createElement('label');
    label.textContent = `새 ${field.label}`;
    const input = doc.createElement('input');
    input.type = 'number'; input.min = field.name === 'deposit' ? '0' : '1'; input.step = 'any'; input.required = true; input.inputMode = 'decimal'; input.name = field.name; input.value = field.value;
    const unit = doc.createElement('span'); unit.textContent = '만원';
    label.append(input, unit); form.append(label);
  }
  const note = doc.createElement('p');
  note.className = 'admin-meta';
  note.textContent = listing.visibility === '잠실살이'
    ? '잠실살이 매물은 가격이 바뀌면 집주인 확인을 다시 적어야 해서 수정 화면으로 이어집니다.'
    : onSave ? '가격만 바뀝니다. 매물 확인일은 그대로 둡니다.' : '수정 화면에서 내용을 확인한 뒤 저장합니다.';
  const actions = doc.createElement('div'); actions.className = 'admin-listing-price-dialog__actions';
  const cancel = doc.createElement('button'); cancel.type = 'button'; cancel.className = 'admin-btn admin-btn--ghost'; cancel.textContent = '취소';
  const submit = doc.createElement('button'); submit.type = 'submit'; submit.className = 'admin-primary'; submit.textContent = onSave ? '가격 저장' : '수정 화면에서 계속';
  actions.append(cancel,submit); form.append(note,actions); dialog.append(title,current,form); doc.body.append(dialog);
  const close = () => { if (dialog.open) dialog.close(); else dialog.remove(); };
  cancel.addEventListener('click',close);
  dialog.addEventListener('click',event => { if (event.target === dialog) close(); });
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (onSave) {
      if (submit.disabled) return;
      submit.disabled = cancel.disabled = true;
      try { await onSave(values); }
      catch {
        note.setAttribute('role','alert');
        note.textContent = '가격 변경을 확인하지 못했어요. 이 창을 닫고 목록에서 현재 가격을 확인해 주세요.';
        cancel.disabled = false;
        cancel.focus();
        return;
      }
    }
    dialog.close();
    if (!onSave) onContinue?.(values);
  });
  dialog.showModal();
  form.querySelector('input')?.focus();
  return dialog;
}
