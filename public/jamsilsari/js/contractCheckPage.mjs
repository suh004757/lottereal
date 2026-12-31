import {checkContract, formatWon, isBlank, parseAmount} from './contractCheck.mjs';

const byId = id => document.getElementById(id);
const type = byId('contract-type');
const periodChoice = byId('period-choice');
const results = byId('contract-results');
const amountKeys = ['total','totalWords','down','middle','balance','rent'];
const inputKeys = [...amountKeys,'signed','middleDate','balanceDate','start','end','period'];
const groups = ['fix','check'];
const label = key => byId(key).labels[0];
const MAX_BYTES = 15*1024*1024;
let found = [], turn = 0;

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

function addFinding(list, {where, written, suggest}) {
  const row = document.createElement('li');
  const place = document.createElement('strong');
  place.textContent = where;
  const parts = document.createElement('dl');
  for (const [name,text] of [['적힌 내용',written],['추천',suggest]]) {
    const box = document.createElement('div');
    const term = document.createElement('dt'), detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = text;
    box.append(term,detail);
    parts.append(box);
  }
  row.append(place,parts);
  list.append(row);
}

for (const key of inputKeys) byId(key).addEventListener('input', () => {
  if (amountKeys.includes(key)) preview(key);
  discardResults();
});
type.addEventListener('change',updateFields);
periodChoice.addEventListener('change',updateFields);
function showResults() {
  discardResults();
  const empty = inputKeys.every(key => isBlank(byId(key).value));
  const raw = Object.fromEntries(inputKeys.map(key => [key,byId(key).value]));
  raw.customPeriod = periodChoice.value==='custom';
  if (!raw.customPeriod) raw.period = periodChoice.value;
  const findings = empty ? [] : [...checkContract(type.value,raw),...found];
  for (const level of groups) {
    const group = findings.filter(item => item.level===level);
    byId(`${level}-group`).hidden = !group.length;
    for (const item of group) addFinding(byId(`${level}-results`),item);
  }
  const wrong = findings.filter(item => item.level==='fix').length;
  byId('contract-summary').textContent = empty ? '아직 적은 숫자가 없어요. PDF를 고르거나 보증금, 매매대금부터 적어 주세요.' :
    wrong ? `고칠 곳이 ${wrong}군데 있어요.` :
    findings.length ? '틀린 숫자는 못 찾았어요. 아래만 한번 봐 주세요.' :
    '적힌 숫자끼리는 맞아요. 계약 상대, 등기부, 특약 내용은 이 화면에서 확인하지 않아요.';
  byId('contract-copy').hidden = !findings.length;
  byId('contract-copied').textContent = '';
  results.hidden = false;
  byId('contract-result-title').focus();
}
byId('contract-check').addEventListener('click',showResults);

byId('contract-copy').addEventListener('click', async () => {
  const lines = [...results.querySelectorAll('.contract-findings li')].map(row => {
    const [written,suggest] = [...row.querySelectorAll('dd')].map(node => node.textContent);
    return `${row.querySelector('strong').textContent}\n적힌 내용: ${written}\n추천: ${suggest}`;
  });
  try {
    await navigator.clipboard.writeText(['계약서 숫자 확인 결과',...lines].join('\n\n'));
    byId('contract-copied').textContent = '복사했어요. 카카오톡이나 문자에 붙여 넣으세요.';
  } catch {
    byId('contract-copied').textContent = '복사하지 못했어요. 화면을 캡처해 주세요.';
  }
});

byId('contract-pdf').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  clearEntry(true);
  const mine = turn;
  const status = byId('contract-pdf-status');
  const say = text => {if (mine===turn) status.textContent = text;};
  const manual = '아래 칸에 직접 적어 주세요.';
  if (file.size>MAX_BYTES) return say(`파일이 너무 커요. ${manual}`);
  say('이 기기에서 읽고 있어요.');
  try {
    const [{textPieces},{readEntry}] = await Promise.all([import('./contractPdf.mjs'),import('./contractReader.mjs')]);
    const pieces = await textPieces(new Uint8Array(await file.arrayBuffer()));
    if (mine!==turn) return;
    if (!pieces.length) return say(`글자가 없는 PDF예요. 사진이나 스캔한 계약서는 아직 못 읽어요. ${manual}`);
    const read = readEntry(pieces);
    if (!read.readable) return say(`계약서의 금액을 찾지 못했어요. ${manual}`);
    type.value = read.type;
    updateFields();
    for (const key of inputKeys) if (read.entry[key]!==undefined) byId(key).value = read.entry[key];
    for (const key of amountKeys) preview(key);
    found = read.found;
    say('읽은 숫자를 아래 칸에 넣었어요. 계약서와 다르면 고친 뒤 다시 눌러 주세요.');
    showResults();
  } catch (error) {
    say(error?.name==='PasswordException' ? `비밀번호가 걸린 PDF예요. ${manual}` : `이 PDF는 열지 못했어요. ${manual}`);
  }
});

function clearEntry(keepFile=false) {
  turn++;
  found = [];
  if (!keepFile) byId('contract-pdf').value = '';
  byId('contract-pdf-status').textContent = '';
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
window.addEventListener('pagehide',() => clearEntry());
window.addEventListener('pageshow',() => clearEntry());
clearEntry();
byId('contract-entry').hidden = false;
