const manual = '잠시 뒤 다시 눌러 보거나 직접 적어 주세요.';
const unavailable = `지금은 건축물대장을 읽지 못했어요. ${manual}`;
const filled = '건축물대장에서 가져왔어요';
const fieldNames = {use:'용도',total_floors:'총층수',approved_on:'사용승인일',area:'전용면적',floor:'해당 층'};
// 공동주택 alone hides whether it is a villa or an apartment; the register keeps that in otherUse.
export function specificUse({mainUse,otherUse}) {
  if (!mainUse) return otherUse;
  const kind = /아파트|연립주택|다세대주택|다가구주택|다중주택/.exec((otherUse || '').replace(/\s/g,''))?.[0];
  return kind && ['공동주택','단독주택'].includes(mainUse) ? `${mainUse}(${kind})` : mainUse;
}
const totalBasis = '건축물대장상 총';
const floorText = floor => floor < 0 ? `지하 ${-floor}층` : `${floor}층`;
const descriptions = {total_floors:floorText,floor:floorText,area:value => `${value}㎡`};
export const unitReasons = Object.freeze({timeout:'정부 서버가 늦어 못 가져왔어요',busy:'정부 서버가 응답하지 않아 못 가져왔어요',
  format:'정부 서버 응답을 읽을 수 없었어요',not_found:'대장에서 이 호수를 찾지 못했어요',limit:'오늘 정부 조회 한도에 닿았어요'});

export function parcelFromAddress(value) {
  // Only take the legal dong, lot and optional building dong from a lot-based address.
  if (/\d\s*호(?![가-힣])|https?:\/\//i.test(value)) return null;
  const match = /(?:^|\s)([가-힣]+동)\s+(산\s*)?(\d{1,4})(?:\s*-\s*(\d{1,4}))?(?:\s*번지)?(?=$|[\s,()])/.exec(value);
  if (!match) return null;
  const prefix = value.slice(0,match.index).trim();
  if (/(?:^|\s)(?!송파구(?:\s|$))[가-힣]+구(?:\s|$)/.test(prefix)) return {outside:true};
  const suffix = value.slice(match.index + match[0].length);
  if (/^\s*-/.test(suffix) || !Number(match[3])) return null;
  const dong = /(?:^|[\s,(])([\da-z-]+\s*동|[가-힣]\s*동)(?=$|[\s,)])/i.exec(suffix);
  return {dong:match[1],lot:`${match[2] ? '산 ' : ''}${match[3]}${match[4] ? `-${match[4]}` : ''}`,
    ...(dong ? {buildingDong:dong[1]} : {})};
}

export async function lookupBuildingRegister(client,payload) {
  const {data,error} = await client.functions.invoke('building-register',{body:payload});
  if (!error) return data;
  // Use fixed local messages for gateway errors; never show raw exceptions.
  const response = error.context;
  if (response?.json) {
    const body = await response.json().catch(() => null);
    const messages = new Map([
      ['district','아직 송파구만 조회할 수 있어요'],
      ['input','주소의 동 이름과 지번, 적어 둔 호수를 확인해 주세요.'],
      ['preparing','건축물대장 조회는 준비 중이에요. 지금은 직접 적어 주세요.'],
      ['forbidden','관리자와 운영 중인 중개사무소만 조회할 수 있어요.'],
      ['user_limit','오늘 조회할 수 있는 횟수를 다 썼어요. 지금은 직접 적어 주세요.'],
      ['global_limit','오늘 대장에서 읽을 수 있는 횟수를 다 썼어요. 지금은 직접 적어 주세요.'],
    ]);
    if (messages.has(body?.error)) return {error:messages.get(body.error)};
    if (response.status === 401) return {error:'다시 로그인한 뒤 조회해 주세요.'};
  }
  return {error:unavailable};
}

export function markBuildingRegisterFields(form, names) {
  form.dispatchEvent(new CustomEvent('buildingregisterfields',{detail:names}));
}

export function mountBuildingRegister({form,address,lookup,root = document.createElement('div'),anchor = input => input.closest('label')}) {
  const make = (tag,text) => Object.assign(document.createElement(tag),{textContent:text});
  const button = text => Object.assign(make('button',text),{type:'button'});
  root.classList.add('building-register');
  root.hidden = false;
  const label = make('label','호수 (조회에만 쓰고 손님에게 보이지 않아요)');
  // Nameless and not in either field map: never serialize with the listing or a draft.
  const unit = Object.assign(make('input',''),{type:'text',maxLength:18,autocomplete:'off'});
  label.append(unit);
  const search = button('건축물대장에서 채우기');
  const status = make('p','');
  status.setAttribute('role','status');
  const choices = make('div','');
  choices.className = 'register-choices';
  root.append(label,search,status,choices);
  const notes = new Map(), watched = new WeakSet(), folded = new Map();
  let generation = 0;
  function unfold(input) {
    const details = folded.get(input);
    if (!details) return;
    details.replaceWith(...Array.from(details.children).slice(1));
    folded.delete(input);
  }
  function fold(input) {
    unfold(input);
    const target = anchor(input);
    const wrapper = input.closest('.admin-field,label');
    if (!target || !wrapper || !input.value || target.parentElement !== wrapper.parentElement) return;
    const details = make('details','');
    details.className = 'register-field-summary';
    const name = fieldNames[input.name] || (input.name === 'parking' ? '주차대수' : '주차 기준');
    const value = descriptions[input.name]?.(Number(input.value)) ?? input.value;
    details.append(make('summary',`${name}: ${value} (건축물대장에서 채움)`));
    target.before(details);
    details.append(target);
    if (target !== wrapper) details.append(wrapper);
    folded.set(input,details);
    return details;
  }
  function clear() {
    ++generation;
    status.textContent = '';
    choices.replaceChildren();
    for (const note of notes.values()) note.remove();
    notes.clear();
    for (const input of folded.keys()) unfold(input);
  }
  address.addEventListener('input',clear);
  unit.addEventListener('input',clear);
  unit.addEventListener('keydown',e => {if (e.key === 'Enter') {e.preventDefault(); search.click();}});
  form.addEventListener('reset',() => {unit.value = ''; clear();});
  const field = name => form.elements.namedItem(name);
  form.addEventListener('buildingregisterfields', event => {
    for (const name of event.detail) {
      if (!Object.hasOwn(fieldNames,name) && !['parking','parking_basis'].includes(name)) continue;
      const input = field(name);
      if (input?.value) markFilled(input);
    }
  });
  const same = (input,value) => input.value === String(value) ||
    (input.type === 'number' && input.value !== '' && Number(input.value) === value);

  function noteFor(input) {
    if (!notes.has(input)) {
      const note = make('div','');
      note.className = 'register-field-note';
      note.setAttribute('aria-live','polite');
      anchor(input).after(note);
      notes.set(input,note);
    }
    if (!watched.has(input)) {
      watched.add(input);
      input.addEventListener('input',() => {
        notes.get(input)?.remove(); notes.delete(input);
        const summary = folded.get(input)?.querySelector('summary');
        if (summary) summary.textContent = `${fieldNames[input.name] || '주차 정보'}: 직접 고친 값`;
      });
      input.addEventListener('change',() => {
        const current = notes.get(input);
        if (current && current.dataset.value !== undefined && current.dataset.value !== input.value) {
          current.remove(); notes.delete(input);
        }
      });
    }
    return notes.get(input);
  }
  function markFilled(input) {
    const note = noteFor(input);
    anchor(input).append(note);
    note.classList.add('is-filled');
    note.setAttribute('aria-hidden','true');
    note.dataset.value = input.value;
    note.textContent = filled;
    return fold(input);
  }
  function replace(entries) {
    let first;
    for (const [input,value] of entries) input.value = String(value);
    for (const [input,value] of entries) {
      if (!same(input,value)) continue;
      input.dispatchEvent(new Event('change',{bubbles:true}));
      const details = markFilled(input);
      first ||= details;
    }
    return first?.querySelector('summary');
  }
  function offer(entries,summary) {
    const conflicts = entries.some(([input,value]) => input.value !== '' && !same(input,value));
    if (!conflicts) {
      const blanks = entries.filter(([input]) => input.value === '');
      replace(blanks);
      return;
    }
    const swap = button('대장 값으로 바꾸기');
    const note = noteFor(entries[0][0]);
    anchor(entries[0][0]).after(note);
    note.classList.remove('is-filled');
    note.removeAttribute('aria-hidden');
    note.dataset.value = entries[0][0].value;
    note.replaceChildren(make('p',summary),swap);
    swap.addEventListener('click',() => {const summary = replace(entries); (summary || entries[0][0]).focus();});
    note.tabIndex = -1;
  }
  function suggest(name,value) {
    const input = field(name);
    if (!input || value == null || value === '') return;
    const text = descriptions[name]?.(value) ?? value;
    const particle = name === 'area' ? '로' : ['total_floors','floor'].includes(name) ? '으로' : '';
    offer([[input,value]],`${fieldNames[name]}: 대장에는 ${text}${particle} 나와요.`);
  }
  function showTitle(building) {
    suggest('use',specificUse(building));
    suggest('total_floors',building.aboveFloors || null);
    suggest('approved_on',building.approvalDate);
    const parking = field('parking'), basis = field('parking_basis');
    if (parking && building.parking === '대장에 없음') {
      const note = noteFor(parking);
      note.dataset.value = parking.value;
      note.textContent = '주차대수: 대장에 없음';
    } else if (parking && basis && Number.isFinite(building.parking)) {
      offer([[parking,building.parking],[basis,totalBasis]],`대장에는 건물 전체 주차가 ${building.parking}대로 나와요.`);
    }
  }
  function useUnit(row) {suggest('area',row.area); suggest('floor',row.floor);}
  function showUnits(rows,hasUnit) {
    if (rows.length > 1) {
      status.textContent = '이 호수는 층별로 따로 나와요. 매물에 적을 층을 골라 주세요.';
      for (const row of rows) {
        const choose = button([row.floor == null ? '층 정보 없음' : floorText(row.floor),row.area == null ? '면적 정보 없음' : `${row.area}㎡`].join(', '));
        choose.onclick = () => {useUnit(row); choices.replaceChildren(); status.textContent = '가져온 값을 확인해 주세요.'; search.focus();};
        choices.append(choose);
      }
    } else {
      if (rows.length) useUnit(rows[0]);
      status.textContent = hasUnit && !rows.length ? '이 호수의 층이나 전용면적을 찾지 못했어요. 직접 적어 주세요.' : '가져온 값을 확인해 주세요. 비어 있는 칸은 직접 적어 주세요.';
    }
  }

  async function run(payload,choice) {
    clear();
    const current = generation, originalAddress = address.value;
    const fresh = () => current === generation && originalAddress === address.value;
    search.disabled = true;
    status.textContent = '건축물대장에서 읽어 오는 중이에요.';
    try {
      const result = await lookup(payload);
      if (!fresh()) return;
      if (result?.error) {status.textContent = result.error; return;}
      const {buildings,units,selected} = result;
      if (!buildings.length) {status.textContent = '이 지번의 건축물대장을 찾지 못했어요. 직접 적어 주세요.'; return;}
      if (choice && (selected !== choice.index || JSON.stringify(buildings[selected]) !== JSON.stringify(choice.building))) {
        status.textContent = '건물 목록이 바뀌었어요. 다시 조회해 주세요.'; return;
      }
      if (buildings.length > 1 && !choice) {
        status.textContent = '이 지번에 건물이 여러 개 있어요. 매물의 건물을 골라 주세요.';
        buildings.forEach((building,index) => {
          const describe = [building.name,building.dong,building.mainUse,building.aboveFloors ? floorText(building.aboveFloors) : null,building.approvalDate].filter(Boolean).join(', ');
          const choose = button(`건물 ${index+1}${describe ? `: ${describe}` : ''}`);
          choose.onclick = () => {
            if (!fresh()) return;
            if (payload.unit) run({...payload,buildingDong:building.dong || '',buildingIndex:index},{building,index});
            else {choices.replaceChildren(); showTitle(building); showUnits([],false); search.focus();}
          };
          choices.append(choose);
        });
        return;
      }
      if (!buildings[selected]) {status.textContent = '주소에 적은 건물 동을 찾지 못했어요. 동을 확인하거나 직접 적어 주세요.'; return;}
      showTitle(buildings[selected]);
      showUnits(units,Boolean(payload.unit));
      if (payload.unit && Object.hasOwn(unitReasons,result.unitStatus)) {
        const label = /호$/.test(payload.unit) ? payload.unit : `${payload.unit}호`;
        status.textContent = `건물은 가져왔어요. ${label}: ${unitReasons[result.unitStatus]}. ${manual}`;
      }
    } catch {
      if (fresh()) status.textContent = unavailable;
    } finally {search.disabled = false;}
  }
  // Leaving the unit field starts the same lookup, so nobody has to find the button.
  unit.addEventListener('change',() => {
    const parcel = parcelFromAddress(address.value);
    if (unit.value.trim() && parcel && !parcel.outside && !search.disabled) search.click();
  });
  search.addEventListener('click',() => {
    clear();
    const parcel = parcelFromAddress(address.value);
    if (parcel?.outside) {status.textContent = '아직 송파구만 조회할 수 있어요'; return;}
    if (!parcel) {status.textContent = '주소에 동 이름과 지번을 적어 주세요. 도로명 주소만 있으면 조회할 수 없어요.'; return;}
    const value = unit.value.trim();
    run({...parcel,...(value ? {unit:value} : {})});
  });
  return root;
}
