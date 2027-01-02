import {formatManwonAmount} from './utils/propertyPrice.mjs';
import {getListingDetailUrl, isCorporateListing} from './utils/listingRoutes.mjs';
const DAY = 86400000;

// Every listing sits in exactly one tab: the place where a customer can see it now.
// Homes are shown only on 잠실살이. The main site shows only buildings with their own page,
// so any other main-site listing is reachable by link but appears in no list.
export const LISTING_TABS = Object.freeze([
  {key:'jamsilsari', label:'잠실살이', pill:'잠실살이에 공개 중', tone:'on', help:'잠실살이 매물 목록과 지도에 보이는 집입니다.', href:'../jamsilsari/'},
  {key:'building', label:'롯데부동산 사옥', pill:'롯데부동산에 공개 중', tone:'on', help:'롯데부동산의 기업 사옥 화면에 보이는 건물입니다.', href:'../corporate-buildings.html'},
  {key:'joint', label:'공동중개', pill:'공동중개', tone:'on', help:'다른 부동산에서 받은 매물입니다. 매물 목록에는 나오지 않고, 링크를 보낸 손님만 볼 수 있습니다.'},
  {key:'imported', label:'올리기 전', pill:'올리기 전', tone:'due', help:'직방 광고에서 가져오거나 텔레그램으로 보낸 매물입니다. 아직 손님에게 보이지 않습니다. 내용을 확인하고 올려 주세요.', optional:true},
  {key:'hidden', label:'손님에게 안 보임', pill:'손님 목록에 안 보임', tone:'due', help:'어느 매물 목록에도 나오지 않습니다. 잠실살이에 올리거나, 거래가 끝났으면 거래 완료를 눌러 주세요.', optional:true},
  {key:'unknown', label:'확인 못 함', pill:'보이는 곳 확인 못 함', tone:'due', help:'어디에 보이는지 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.', optional:true},
  {key:'closed', label:'거래 완료', pill:'거래 완료', tone:'off', help:'사이트에서 내린 매물입니다. 기록은 그대로 남아 있고 다시 공개할 수 있습니다.'},
  {key:'deleted', label:'삭제함', pill:'삭제함', tone:'off', help:'목록에서 숨긴 매물입니다. 언제든 복구할 수 있습니다.'},
]);

export function verificationAgeDays(listing, now = Date.now()) {
  const timestamp = Date.parse(listing?.last_verified_at || '');
  return Number.isFinite(timestamp) ? Math.max(0, Math.floor((now - timestamp) / DAY)) : null;
}

export function listingTab(listing) {
  if (listing?.admin_deleted_at) return 'deleted';
  if (listing?.closed_at) return 'closed';
  if (listing?.visibility === '잠실살이') return 'jamsilsari';
  if (listing?.joint) return 'joint';
  if (listing?.visibility !== '롯데부동산') return 'unknown';
  const ownPage = !getListingDetailUrl(listing).startsWith('listing-detail.html');
  return ownPage || isCorporateListing(listing) ? 'building' : 'hidden';
}

export function listingDue(listing, now = Date.now()) {
  if (listing?.admin_deleted_at || listing?.closed_at) return false;
  const age = verificationAgeDays(listing, now);
  return age === null || age >= 30;
}

export function listingTabCounts(rows, now = Date.now()) {
  const counts = Object.fromEntries(LISTING_TABS.map(({key}) => [key,0]));
  counts.due = 0;
  for (const row of rows || []) {
    counts[listingTab(row)] += 1;
    if (listingDue(row, now)) counts.due += 1;
  }
  return counts;
}

export function filterListingTab(rows, tab = 'jamsilsari', now = Date.now()) {
  return (rows || []).filter(row => tab === 'due' ? listingDue(row, now) : listingTab(row) === tab);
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
  // Before the item acts, so a dialog it opens hands focus back to the visible button.
  const onPick = event => {
    if (!event.target.closest?.('.admin-listing-menu :is(button,a)')) return;
    const menu = event.target.closest('details[data-listing-menu]');
    menu.querySelector('summary')?.focus();
    menu.open = false;
  };
  root.addEventListener('toggle', onToggle, true);
  root.addEventListener('click', onPick, true);
  doc.addEventListener('pointerdown', onPointer);
  doc.addEventListener('keydown', onKey);
  return () => {
    root.removeEventListener('toggle', onToggle, true);
    root.removeEventListener('click', onPick, true);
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
    // Reading "8억 → 8억 5,000만원" catches a wrong digit before it is saved.
    const change = doc.createElement('output'); change.className = 'admin-listing-price-dialog__change'; change.htmlFor = field.name;
    const before = field.value === '' ? '미입력' : formatManwonAmount(field.value) || '0원';
    const showChange = () => { change.textContent = input.value !== '' && Number(input.value) !== Number(field.value) ? `${before} → ${formatManwonAmount(input.value) || '0원'}` : ''; };
    input.addEventListener('input', showChange);
    label.append(input, unit, change); form.append(label);
  }
  const note = doc.createElement('p');
  note.className = 'admin-meta';
  note.textContent = onSave ? '가격만 바뀝니다. 매물 확인일은 그대로 둡니다.' : '수정 화면에서 내용을 확인한 뒤 저장합니다.';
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
      submit.disabled = true;
      const inputs = [...form.querySelectorAll('input')];
      inputs.forEach(input => { input.readOnly = true; });
      note.removeAttribute('role');
      note.textContent = '가격을 저장하는 중입니다.';
      try { await onSave(values,() => dialog.open); }
      catch {
        if (!dialog.open) return;
        note.setAttribute('role','alert');
        note.textContent = '가격 변경을 확인하지 못했습니다. 다시 누르면 현재 가격을 먼저 확인합니다.';
        submit.disabled = false;
        inputs.forEach(input => { input.readOnly = false; });
        submit.focus();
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
