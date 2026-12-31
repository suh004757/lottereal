import {checkContract, formatWon, isBlank, parseAmount} from './contractCheck.mjs';

const byId = id => document.getElementById(id);
const type = byId('contract-type');
const periodChoice = byId('period-choice');
const results = byId('contract-results');
const amountKeys = ['total','totalWords','down','middle','balance','rent'];
const inputKeys = [...amountKeys,'signed','middleDate','balanceDate','start','end','period'];
const groups = ['fix','check'];
const label = key => byId(key).labels[0];

function preview(key) {
  const input = byId(key).value;
  const parsed = parseAmount(input);
  byId(`${key}-preview`).textContent = parsed!==null ? formatWon(parsed) : isBlank(input) ? '' : '금액을 읽기 어려워요.';
}

function discardResults() {
  results.hidden = true;
  byId('contract-summary').textContent = '';
  for (const level of groups) byId(`${level}-results`).replaceChildren();
}

function updateFields() {
  const sale = type.value==='sale';
  label('total').textContent = sale ? '매매대금' : '보증금';
  byId('rent-field').hidden = type.value!=='rent';
  byId('lease-fields').hidden = sale;
  byId('custom-period').hidden = sale || periodChoice.value!=='custom';
  discardResults();
}

function addFinding(list, {message, fields}) {
  const item = document.createElement('li');
  const text = document.createElement('p');
  text.textContent = message;
  const actions = document.createElement('div');
  actions.className = 'contract-jumps';
  for (const field of fields) {
    const key = field==='period' && periodChoice.value!=='custom' ? 'period-choice' : field;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${label(key).textContent.replace(/ \(선택\)$/u,'')} 칸으로 가기`;
    button.addEventListener('click', () => byId(key).focus());
    actions.append(button);
  }
  item.append(text,actions);
  list.append(item);
}

for (const key of inputKeys) byId(key).addEventListener('input', () => {
  if (amountKeys.includes(key)) preview(key);
  discardResults();
});
type.addEventListener('change',updateFields);
periodChoice.addEventListener('change',updateFields);
byId('contract-check').addEventListener('click', () => {
  discardResults();
  if (inputKeys.every(key => isBlank(byId(key).value))) {
    byId('contract-summary').textContent = '아직 적은 숫자가 없어요. 보증금이나 매매대금부터 적어 주세요.';
    for (const level of groups) byId(`${level}-group`).hidden = true;
    byId('contract-reminder').hidden = true;
    results.hidden = false;
    byId('contract-result-title').focus();
    return;
  }
  const raw = Object.fromEntries(inputKeys.map(key => [key,byId(key).value]));
  raw.customPeriod = periodChoice.value==='custom';
  if (!raw.customPeriod) raw.period = periodChoice.value;
  const findings = checkContract(type.value,raw);
  for (const level of groups) {
    const group = findings.filter(item => item.level===level);
    byId(`${level}-group`).hidden = !group.length;
    for (const item of group) addFinding(byId(`${level}-results`),item);
  }
  byId('contract-summary').textContent = findings.some(item => item.level==='fix') ? '서로 맞지 않는 숫자가 있어요.' :
    findings.length ? '확인하지 못했거나 다시 볼 항목이 있어요.' :
    '적어 주신 숫자끼리는 맞아요. 계약 상대, 등기부, 특약은 이 화면에서 확인하지 않아요.';
  byId('contract-reminder').hidden = !findings.length;
  results.hidden = false;
  byId('contract-result-title').focus();
});

function clearEntry() {
  for (const key of inputKeys) byId(key).value = '';
  for (const key of amountKeys) preview(key);
  type.value = 'lease';
  periodChoice.value = '';
  updateFields();
}
byId('contract-clear').addEventListener('click', () => {
  clearEntry();
  type.focus();
});
// Nothing is submitted or saved; clear any restored values when leaving or returning.
window.addEventListener('pagehide',clearEntry);
window.addEventListener('pageshow',clearEntry);
clearEntry();
byId('contract-entry').hidden = false;
