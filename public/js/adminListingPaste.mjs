import {parseListingPaste} from './listingTextParser.mjs';
import {formatManwonAmount} from './utils/propertyPrice.mjs';
import {loadComplexes} from '../jamsilsari/js/complexData.mjs';

const legalFields = new Set(['area','use','floor','total_floors','rooms','baths','parking','direction','direction_basis','approved_on','move_in_mode','move_in_date','fee','fee_basis']);
const fieldLabels = {transactionType:'거래 종류', title:'매물 이름', address:'주소', price:'가격', deposit:'보증금', monthlyRent:'월세', description:'설명', area:'전용면적', use:'용도', floor:'해당 층', total_floors:'총층수', rooms:'방 수', baths:'욕실 수', parking:'주차대수', direction:'방향', direction_basis:'방향 기준', approved_on:'사용승인일', move_in_mode:'입주가능일', move_in_date:'입주 날짜', fee:'관리비', fee_basis:'관리비 부과 방식'};

export function mountListingPaste(form, {focusField, refresh, complete = () => {}}) {
  const button = form.querySelector('[data-fill-listing-text]');
  const status = form.querySelector('[data-paste-status]');
  const review = form.querySelector('[data-paste-review]');
  const summary = form.querySelector('[data-paste-summary]');
  const list = review.querySelector('[data-paste-notes] ul');
  const filledList = review.querySelector('[data-paste-filled] ul');
  const control = name => form.elements.namedItem(name);
  const source = control('pasteText');
  const document = form.ownerDocument;
  let generation = 0;
  function clearReview() {
    status.textContent = '';
    list.replaceChildren();
    filledList.replaceChildren();
    review.hidden = true;
    if (summary) summary.hidden = true;
  }
  source.addEventListener('input', () => { ++generation; clearReview(); });
  form.addEventListener('reset', () => {
    ++generation;
    clearReview();
    for (const field of form.querySelectorAll('[data-autofilled]')) delete field.dataset.autofilled;
  });
  function shownValue(name) {
    const field = control(name);
    if (['price','deposit','monthlyRent','fee'].includes(name)) return field.value === '0' ? '없음' : formatManwonAmount(field.value);
    const text = field.tagName === 'SELECT' ? field.selectedOptions[0]?.textContent : field.value;
    return text.length > 40 ? `${text.slice(0,40)}…` : text;
  }
  function renderItem(name, message, target = list) {
    const item = document.createElement('li');
    if (name && control(name)) {
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = message;
      jump.addEventListener('click', () => {
        if (legalFields.has(name) && form.querySelector('[name="listingChannel"]:checked')?.value !== 'jamsilsari') {
          focusField('listingChannel');
        } else focusField(name);
      });
      item.append(jump);
    } else item.textContent = message;
    target.append(item);
  }
  button.addEventListener('click', async () => {
    const token = ++generation;
    const text = source.value;
    clearReview();
    if (!text.trim()) { status.textContent = '채운 칸 0개. 먼저 매물 글을 붙여 넣어 주세요.'; return; }
    status.textContent = '붙여 넣은 글을 읽는 중이에요.';
    const catalog = await loadComplexes().catch(() => null);
    if (token !== generation || source.value !== text) return;
    const {tx, fields, notes, removedPrivate, title, description} = parseListingPaste(text, catalog?.complexes);
    const values = {...fields, transactionType:tx, address:fields.location};
    delete values.location;
    delete values.rent;
    delete values.move_in;
    if (tx === '전세') { values.price = values.deposit; delete values.deposit; }
    if (tx === '월세') values.monthlyRent = fields.rent;
    if (fields.move_in === '즉시') values.move_in_mode = '즉시';
    else if (/^\d{4}-\d{2}-\d{2}$/.test(fields.move_in ?? '')) {
      values.move_in_mode = 'date';
      values.move_in_date = fields.move_in;
    }
    const reviewNotes = notes.map(({field, message}) => [{location:'address',move_in:'move_in_mode'}[field] || field, message]);
    const has = name => control(name) && (control(name).value !== '' || control(name).validity?.badInput);
    const isConflict = name => has(name) && values[name] != null && control(name).value !== String(values[name]);
    const conflicts = new Set(Object.keys(values).filter(isConflict));
    if (conflicts.has('transactionType')) {
      for (const key of ['price','deposit','monthlyRent']) delete values[key];
    }
    if (conflicts.has('address')) {
      for (const key of ['transactionType','price','deposit','monthlyRent','approved_on','use','area','floor','total_floors','rooms','baths','parking','direction','direction_basis','move_in_mode','move_in_date','fee','fee_basis']) delete values[key];
    }
    if (has('move_in_mode') || has('move_in_date')) {
      if (!(control('move_in_mode').value === 'date' && !has('move_in_date'))) delete values.move_in_date;
      delete values.move_in_mode;
    }
    if (has('floor_band')) delete values.floor;
    if (has('floor_band') && fields.floor != null) reviewNotes.push(['floor_band', '입력한 층 구분을 유지했어요. 해당 층을 확인해 주세요.']);
    if (has('fee_basis') || has('fee')) {
      if (control('fee_basis').value === '관리비 없음') delete values.fee;
      if (has('fee') && control('fee').value !== '0' && values.fee_basis === '관리비 없음') delete values.fee_basis;
    }
    if (!conflicts.size) Object.assign(values, {title, description});
    const filled = [];
    for (const [name, value] of Object.entries(values)) {
      const field = control(name);
      if (!field || has(name) || value == null || value === '') continue;
      if (field.tagName === 'SELECT' && ![...field.options].some(option => option.value === String(value))) continue;
      field.value = String(value);
      if (!field.value) continue;
      field.dataset.autofilled = '';
      field.addEventListener('input', () => { delete field.dataset.autofilled; }, {once:true});
      filled.push(name);
    }
    refresh();
    status.textContent = `채운 칸 ${filled.length}개`;
    if (removedPrivate) renderItem(null, '전화번호, 상세 동·호수, 출입 번호가 공개되지 않게 뺐어요.');
    if (!catalog) renderItem('address', '단지 자료를 읽지 못했어요. 주소를 확인해 주세요.');
    for (const name of conflicts) renderItem(name, `${fieldLabels[name]}: 이미 입력한 값과 달라 바꾸지 않았어요.`);
    for (const [name, message] of reviewNotes) renderItem(name, message);
    for (const name of filled) renderItem(name, `${fieldLabels[name]} ${shownValue(name)}`, filledList);
    list.parentElement.hidden = !list.children.length;
    filledList.parentElement.hidden = !filled.length;
    review.hidden = !list.children.length && !filled.length;
    if (summary) {
      summary.textContent = `글에서 ${filled.length}칸을 채웠어요. ${list.children.length ? `확인할 내용 ${list.children.length}개가 있어요.` : '읽어 온 값을 확인해 주세요.'}`;
      summary.hidden = false;
    }
    complete();
  });
}
