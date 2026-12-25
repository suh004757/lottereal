import {formatAdminListingPrice} from './adminListingPresentation.mjs';

const labels = ['게시할 곳','거래와 가격','집 정보','사진과 설명','의뢰 확인'];
const aliases = {move_in:'move_in_mode', location:'address'};

export function mountListingSteps(form) {
  const list = form.querySelector('[data-listing-steps]');
  const prev = form.querySelector('[data-listing-prev]');
  const next = form.querySelector('[data-listing-next]');
  const submit = form.querySelector('[type=submit]');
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
    for (const panel of panels) panel.toggleAttribute('data-other-step', Number(panel.dataset.step) !== active);
    buttons.forEach((button,i) => {
      if (i === active) button.setAttribute('aria-current','step');
      else button.removeAttribute('aria-current');
    });
    prev.hidden = active === 0;
    next.hidden = active === labels.length - 1;
    submit.toggleAttribute('data-other-step', active !== labels.length - 1);
    if (!next.hidden) next.textContent = `다음: ${labels[active + 1]}`;
    if (focus) buttons[active].focus();
  }
  prev.addEventListener('click',() => show(active - 1,true));
  next.addEventListener('click',() => show(active + 1,true));
  function focusError(errors) {
    const names = new Set(Object.keys(errors).map(key => aliases[key] || key));
    const first = [...form.elements].find(control => names.has(control.name) && control.type !== 'hidden' && control.closest('[data-step]'));
    if (!first) { buttons[active].focus(); return; }
    show(Number(first.closest('[data-step]').dataset.step));
    for (let node = first.parentElement; node && node !== form; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    first.focus();
  }
  function update(values) {
    form.querySelector('[data-preview-place]').textContent = [values.transactionType, values.district].filter(Boolean).join(' · ');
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
  show(0);
  return {show, focusError, update, isFinal: () => active === labels.length - 1};
}
