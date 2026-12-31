import {formatAdminListingPrice} from './adminListingPresentation.mjs';

const labels = ['시작','집','가격','사진','확인'];
const aliases = {move_in:'move_in_mode', location:'address',tier:'confirmation_source',authority:'delegation_confirmed',advertising_terms:'advertising_choice'};

export function mountListingSteps(form) {
  const list = form.querySelector('[data-listing-steps]');
  const prev = form.querySelector('[data-listing-prev]');
  const next = form.querySelector('[data-listing-next]');
  const submit = form.querySelector('[type=submit]');
  const remaining = form.querySelector('[data-required-remaining]');
  let missing = [];
  if (remaining) remaining.onclick = () => { if (missing.length) focusError({[missing[0]]:true}); };
  const panels = [...form.querySelectorAll('[data-step]')];
  let active = 0;
  const buttons = labels.map((label,index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${index + 1}. ${label}`;
    button.addEventListener('click',() => show(index));
    li.append(button);
    list.append(li);
    return button;
  });
  function show(index, focus = false) {
    active = index;
    form.dataset.currentStep = String(index);
    for (const panel of panels) panel.toggleAttribute('data-other-step', Number(panel.dataset.step) !== active);
    buttons.forEach((button,i) => {
      if (i === active) button.setAttribute('aria-current','step');
      else button.removeAttribute('aria-current');
    });
    prev.hidden = active === 0;
    next.hidden = active === 0 || active === labels.length - 1;
    submit.toggleAttribute('data-other-step', active !== labels.length - 1);
    if (!next.hidden) next.textContent = `다음: ${labels[active + 1]}`;
    // Each step starts at its first field, not where the last one was left.
    const scroller = form.querySelector('.admin-listing-scroll');
    if (scroller) scroller.scrollTop = 0;
    if (focus) buttons[active].focus({preventScroll:true});
    form.dispatchEvent(new Event('listingstep'));
  }
  prev.addEventListener('click',() => show(active - 1,true));
  next.addEventListener('click',() => show(active + 1,true));
  function focusError(errors) {
    const names = new Set(Object.keys(errors).map(key => aliases[key] || key));
    const candidates = [...form.elements].filter(control => (names.has(control.name) || names.has(control.name.replace(/^choice_/,''))) && control.type !== 'hidden' && control.closest('[data-step]') && !control.closest('[hidden]:not(.admin-listing-editor)'));
    // The markup is not in step order; lead people to the earliest step first.
    const stepOf = control => Number(control.closest('[data-step]').dataset.step);
    candidates.sort((a,b) => stepOf(a) - stepOf(b));
    const first = candidates.find(control => control.checked) || candidates[0];
    if (!first) { buttons[active].focus(); return; }
    show(Number(first.closest('[data-step]').dataset.step));
    for (let node = first.parentElement; node && node !== form; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    first.focus();
  }
  function update(values) {
    form.querySelector('[data-preview-place]').textContent = [values.transactionType, values.district].filter(Boolean).join(', ');
    form.querySelector('[data-preview-title]').textContent = values.title || '매물 이름을 적어 주세요';
    form.querySelector('[data-preview-price]').textContent = values.transactionType ? formatAdminListingPrice({...values,property_type:values.transactionType,monthly_rent:values.monthlyRent}) : '거래 종류와 가격을 적어 주세요';
    const photo = form.querySelector('[data-preview-photo]');
    const src = form.querySelector('#imagePreview img')?.src;
    if (!src) photo.textContent = '사진 없음';
    else if (photo.firstElementChild?.src !== src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '매물 대표 사진';
      photo.replaceChildren(img);
    }
  }
  function renderMissing(names) {
    missing = names;
    if (remaining) {
      const label = names.length ? `남은 필수 칸 ${names.length}개` : '필수 칸을 모두 채웠어요';
      if (remaining.textContent !== label) remaining.textContent = label;
      remaining.disabled = !names.length;
    }
    const list = form.querySelector('[data-missing-fields]');
    if (list.dataset.names === names.join(',')) return;
    list.dataset.names = names.join(',');
    list.parentElement.hidden = !names.length;
    list.replaceChildren(...names.map(name => {
      const key = aliases[name] || name;
      const control = form.querySelector(`[name="${CSS.escape(key)}"]`);
      const group = form.querySelector(`[name="choice_${CSS.escape(key)}"]`)?.closest('[role=radiogroup]');
      const label = group?.getAttribute('aria-label') || (control?.type === 'radio' && control.closest('.admin-confirmation-question')?.querySelector('h3')?.textContent) || control?.labels?.[0]?.textContent || '';
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = (name === 'listingChannel' ? '게시할 곳' : name === 'office_verified' ? '사무소 등록증과 전화번호 확인' : label.replace(/\s*필수.*$/s,'').trim()) || '입력 내용 확인';
      button.onclick = () => focusError({[name]:true});
      item.append(button);
      return item;
    }));
  }
  show(0);
  return {show, focusError, update, renderMissing, current: () => active, isFinal: () => active === labels.length - 1};
}
