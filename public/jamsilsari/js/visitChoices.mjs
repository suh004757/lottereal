import {el} from './shared.mjs';
import {VISIT_TIMES,dateLabel,visitDays} from './visitModel.mjs';

export function visitChoices(target,{days = [],times = []} = {}) {
  function group(name,title,options,selected,max) {
    const fieldset = el('fieldset');
    const hint = el('p',max ? '최대 3일까지 고를 수 있어요.' : '하나 이상 골라 주세요.',{class:'fine',id:`visit-${name}-hint`});
    fieldset.setAttribute('aria-describedby',hint.id);
    const chips = el('div',null,{class:'visit-chips'});
    const controls = options.map(([value,text]) => {
      const label = el('label');
      const input = el('input',null,{type:'checkbox',name,value});
      input.checked = selected.includes(value);
      label.append(input,el('span',text)); chips.append(label);
      return input;
    });
    const checked = () => controls.filter(input => input.checked).map(input => input.value);
    function limit() {
      const full = Boolean(max && checked().length >= max);
      for (const input of controls) input.disabled = full && !input.checked;
    }
    fieldset.addEventListener('change',limit); limit();
    fieldset.append(el('legend',title),hint,chips);target.append(fieldset);
    return {checked,focus:() => controls[0].focus()};
  }
  target.replaceChildren();
  const dates = group('days','언제 보실 수 있어요?',visitDays().map(day => [day,dateLabel(day)]),days,3);
  const slots = group('times','어느 때가 좋으세요?',Object.entries(VISIT_TIMES),times);
  return message => {
    const chosen = dates.checked(), periods = slots.checked();
    if (!chosen.length || !periods.length) {
      message.textContent = !chosen.length ? '보고 싶은 날짜를 하나 이상 골라 주세요.' : '좋은 시간대를 하나 이상 골라 주세요.';
      (!chosen.length ? dates : slots).focus();return null;
    }
    return {p_days:chosen,p_times:periods};
  };
}
