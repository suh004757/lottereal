import {$,el,guardAccountScreen,paintAuthLink} from './shared.mjs';
import {unitReasons,parcelFromAddress,specificUse} from '../../js/buildingRegister.mjs';
import {clearBuildingTransfers,saveBuildingTransfer,takeBuildingTransfer} from '../../js/buildingTransfer.mjs';
import {downloadBuildingPdf} from './buildingPdf.mjs';

const dongs = '가락동 거여동 마천동 문정동 방이동 삼전동 석촌동 송파동 신천동 오금동 장지동 잠실동 풍납동'.split(' ');
const dateTime = new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
const buildingDate = new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeZone:'Asia/Seoul'});
const absent = '대장에 없음';
const unknown = '확인 안 됨';
const display = (value,suffix = '') => value == null || value === '' ? unknown : value === absent ? absent : `${value}${suffix}`;
const floor = value => value < 0 ? `지하 ${-value}층` : display(value,'층');
const reasons = {...unitReasons,login:'다시 로그인해 주세요',forbidden:'이 계정은 조회할 수 없어요',disabled:'손님 조회는 아직 열리지 않았어요',
  expired:'이어 조회할 수 없어요. 처음부터 다시 조회해 주세요',user_limit:'오늘 조회 횟수를 다 썼어요',
  global_limit:'오늘 전체 조회 한도에 닿았어요. 내일 다시 조회해 주세요',preparing:'조회 기능은 준비 중이에요',
  input:'동 이름, 번지와 호수를 확인해 주세요',district:'송파구 동 이름을 골라 주세요'};
const reason = code => Object.hasOwn(reasons,code) ? reasons[code] : '잠시 뒤 다시 시도해 주세요';
const canRetry = code => !['login','forbidden','disabled','expired','limit','user_limit','global_limit','not_found'].includes(code);

export function resultRows(building,units,unitRequested,unitMessage,checkedAt) {
  let approval = display(building.approvalDate);
  if (building.approvalDate && checkedAt) {
    const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date(checkedAt));
    const years = Number(today.slice(0,4))-Number(building.approvalDate.slice(0,4))-(today.slice(5)<building.approvalDate.slice(5) ? 1 : 0);
    if (Number.isInteger(years) && years >= 0) approval += ` (${years === 0 ? '1년 미만' : `${years}년 지남`})`;
  }
  const rows = [['건물 이름',display(building.name)],['건물 동',display(building.dong)],['사용승인일',approval],
    ['지상 층수',display(building.aboveFloors,'층')],['지하 층수',display(building.belowFloors,'층')]];
  if (building.households > 0) rows.push(['세대 수',display(building.households,'세대')]);
  if (building.families > 0) rows.push(['가구 수',display(building.families,'가구')]);
  if (!(building.households > 0) && !(building.families > 0)) rows.push(['세대·가구 수',unknown]);
  rows.push(['주용도',display(specificUse(building))],['구조',display(building.structure)],
    ['주차',building.parking === absent ? absent : building.parking == null ? unknown : `건물 전체 ${building.parking}대`],
    ['승강기',display(building.elevators,'대')]);
  if (unitRequested) {
    if (units.length) {
      rows.push(['해당 층',units.map(row => floor(row.floor)).join(', ')],['전용면적',units.map(row => display(row.area,'㎡')).join(', ')]);
    } else rows.push(['호수 정보',unitMessage]);
  }
  return rows;
}

async function start() {
  const form = $('#building-form');
  const adminView = new URLSearchParams(location.search).get('view') === 'admin';
  const dong = $('#building-dong'), lot = $('#building-lot'), block = $('#building-block'), unit = $('#building-unit');
  dong.append(...dongs.map(value => el('option',value,{value})));
  const client = adminView ? (await import('../../js/config/supabaseConfig.js')).getSupabaseClient() : (await import('./client.mjs')).getClient(true);
  const {data} = await client.auth.getSession();
  if (!data?.session?.user?.id) {
    clearBuildingTransfers();
    if (adminView) $('#building-login a').href = '../admin/login.html?return=building';
    return;
  }
  const actor = data.session.user.id;
  if (!adminView) guardAccountScreen();
  else addEventListener('storage', event => {if (!event.key || /^sb-.*-auth-token$/.test(event.key)) {
    void client.auth.getSession().then(({data}) => {
      if (data?.session?.user?.id !== actor) {clearBuildingTransfers();location.reload();}
    });
  }});
  paintAuthLink(true);
  const seed = takeBuildingTransfer('lookup',actor);
  if (seed) {
    const parcel = parcelFromAddress(seed.address);
    if (parcel && !parcel.outside && dongs.includes(parcel.dong)) {dong.value = parcel.dong;lot.value = parcel.lot;block.value = parcel.buildingDong ?? '';}
  }
  $('#building-login').hidden = true;
  form.hidden = false;
  const progress = $('#building-progress'), result = $('#building-result'), choices = $('#building-choices');
  const submit = $('button[type="submit"]',form), actionStatus = $('#building-action-status');
  let payload, ticket, building, units = [], rows = [], selection, buildingCheckedAt, unitCheckedAt, role, address, unitMessage, pending = false;
  function paint(name,text,retry = false) {
    $(`#stage-${name}`).textContent = text;
    $(`#retry-${name}`).hidden = !retry;
  }
  function locked(value) {
    pending = value;
    for (const input of [dong,lot,block,unit,submit,...progress.querySelectorAll('button')]) input.disabled = value;
  }
  async function lookup(input) {
    try {
      const {data} = await client.auth.getSession();
      if (data?.session?.user?.id !== actor) return {error:'login'};
      const {data: body,error} = await client.functions.invoke('building-register',{body:input,headers:{Authorization:`Bearer ${data.session.access_token}`}});
      if (!error) return body ?? {error:'unavailable'};
      return await error.context?.json?.().catch(() => null) ?? {error:error.context?.status === 401 ? 'login' : 'unavailable'};
    } catch {return {error:'unavailable'};}
  }
  function showResult() {
    if (!building) return;
    const base = `서울 송파구 ${payload.dong} ${payload.lot}`;
    address = `${base}${building.dong ? `, ${building.dong}` : ''}`;
    const unitName = payload.unit && (/호$/.test(payload.unit) ? payload.unit : `${payload.unit}호`);
    $('#building-address').textContent = unitName ? `${address}, ${unitName}` : address;
    $('#building-building-time').textContent = buildingDate.format(new Date(buildingCheckedAt));
    const unitTime = $('#building-unit-time');
    unitTime.parentElement.hidden = !unitCheckedAt;
    unitTime.textContent = unitCheckedAt ? dateTime.format(new Date(unitCheckedAt)) : '';
    rows = resultRows(building,units,Boolean(unitName),unitMessage,buildingCheckedAt);
    $('#building-rows').replaceChildren(...rows.map(([label,value]) => {
      const row = el('tr');row.append(el('th',label,{scope:'row'}),el('td',value));return row;
    }));
    $('#building-handoff').textContent = role === 'customer' ? '이 집 내놓기' : '이 값으로 매물 적기';
    $('#building-pdf').disabled = unitMessage === '확인 중이에요.';
    $('#building-handoff').disabled = $('#building-pdf').disabled;
    result.hidden = false;
  }
  async function unitStep() {
    unitMessage = '확인 중이에요.';
    paint('unit',unitMessage);showResult();
    const found = await lookup({...payload,stage:'unit',ticket,buildingIndex:selection,buildingDong:building.dong ?? ''});
    const sameBuilding = JSON.stringify(found.buildings?.[found.selected]) === JSON.stringify(building);
    const code = found.error ?? found.unitStatus ?? (sameBuilding && found.units?.length ? null : 'not_found');
    units = !code && sameBuilding ? found.units : [];
    unitMessage = units.length ? '가져왔어요.' : `못 가져왔어요. ${reason(sameBuilding || found.error ? code : 'expired')}.`;
    paint('unit',unitMessage,!units.length && (sameBuilding || found.error) && canRetry(code));
    if (units.length) unitCheckedAt = found.unitCheckedAt;
    showResult();
  }
  async function choose(row,index) {
    selection = index;building = row;choices.replaceChildren();
    paint('building','가져왔어요.');
    if (payload.unit) await unitStep();
    else {paint('unit','호수를 적지 않아 조회하지 않았어요.');showResult();}
  }
  async function buildingStep() {
    paint('building','확인 중이에요.');
    const found = await lookup({...payload,stage:'building',...(ticket ? {ticket} : {})});
    ticket = found.ticket ?? ticket;
    if (found.error) {
      const code = found.reason ?? found.error;
      if (['input','district'].includes(code)) paint('address',`못 확인했어요. ${reason(code)}.`,true);
      paint('building',`못 가져왔어요. ${reason(code)}.`,canRetry(code) && !['input','district'].includes(code));
      if (payload.unit) paint('unit','건물 정보를 가져오면 확인해요.');
      return;
    }
    if (!found.buildings?.length) {paint('building','못 가져왔어요. 이 번지에서 건물을 찾지 못했어요.',true);return;}
    ({buildingCheckedAt,role} = found);
    if (found.selected != null && found.buildings[found.selected]) return choose(found.buildings[found.selected],found.selected);
    paint('building','목록을 가져왔어요. 건물을 골라 주세요.');
    found.buildings.forEach((row,index) => {
      const button = el('button',[`건물 ${index+1}`,row.name,row.dong,specificUse(row),row.approvalDate].filter(Boolean).join(', '),{type:'button'});
      button.onclick = () => void run(() => choose(row,index));choices.append(button);
    });
  }
  async function run(step) {
    if (pending) return;
    locked(true);
    try {await step();} finally {locked(false);}
  }
  function clear() {
    progress.hidden = result.hidden = true;choices.replaceChildren();actionStatus.textContent = '';
    payload = ticket = building = selection = buildingCheckedAt = unitCheckedAt = role = address = unitMessage = undefined;units = [];rows = [];
  }
  function addressStep() {
    clear();progress.hidden = false;
    paint('address','확인 중이에요.');paint('building','주소를 확인한 뒤 조회해요.');paint('unit','아직 조회하지 않았어요.');
    const values = {dong:dong.value,lot:lot.value.trim(),buildingDong:block.value.trim(),unit:unit.value.trim()};
    if (!dongs.includes(values.dong) || !/^(?:산\s*)?[0-9]{1,4}(?:\s*-\s*[0-9]{1,4})?$/.test(values.lot)
      || !Number(values.lot.replace(/^산\s*/,'').split('-')[0]) || (values.buildingDong && !/^[\da-z가-힣 -]{1,40}$/i.test(values.buildingDong))
      || (values.unit && !/^[\da-z가-힣-]{1,16}\s*(?:호)?$/i.test(values.unit))) {
      paint('address','못 확인했어요. 동 이름, 번지와 호수 형식을 확인해 주세요.',true);return;
    }
    payload = values;paint('address','주소 형식을 확인했어요.');
    if (!payload.unit) paint('unit','호수를 적지 않아 조회하지 않았어요.');
    return buildingStep();
  }
  form.onsubmit = event => {event.preventDefault();void run(addressStep);};
  form.addEventListener('input',() => {if (!pending) clear();});
  $('#retry-address').onclick = () => void run(addressStep);
  $('#retry-building').onclick = () => void run(buildingStep);
  $('#retry-unit').onclick = () => void run(unitStep);
  $('#building-pdf').onclick = async () => {
    const pdfButton = $('#building-pdf');
    if (pdfButton.disabled) return;
    pdfButton.disabled = true;actionStatus.textContent = 'PDF를 만들고 있어요. 몇 초 걸릴 수 있어요.';
    // Let the message paint before the page is busy drawing.
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)));
    try {await downloadBuildingPdf({address:$('#building-address').textContent,
      buildingCheckedAt:$('#building-building-time').textContent,
      unitCheckedAt:unitCheckedAt ? $('#building-unit-time').textContent : '',rows});actionStatus.textContent = 'PDF를 내려받았어요.';}
    catch {actionStatus.textContent = 'PDF를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.';}
    finally {pdfButton.disabled = false;}
  };
  $('#building-handoff').onclick = () => {
    const target = ['admin','office'].includes(role) ? role : 'customer';
    if (!saveBuildingTransfer(target,{address,building,unit:units.length === 1 ? units[0] : null},actor)) {
      actionStatus.textContent = '이 기기에서 값을 넘기지 못했어요. 주소를 직접 적어 주세요.';return;
    }
    location.assign({customer:'request.html',office:'office.html#office-draft-heading',admin:'../admin/dashboard.html#properties'}[target]);
  };
  submit.disabled = false;
}

if (typeof document !== 'undefined') start().catch(() => {});
