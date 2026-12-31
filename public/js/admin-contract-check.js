import {getCurrentSessionUser, signOutAdmin} from './services/authService.js';
import {mountAdminNav} from './adminNav.mjs';
import {checkNotes} from './adminContractNotes.mjs';
import {findingRow, findingsText} from '../jamsilsari/js/contractFindings.mjs';
import {checkContract} from '../jamsilsari/js/contractCheck.mjs';

const byId = id => document.getElementById(id);
const kind = byId('contract-kind'), notes = byId('contract-notes'), status = byId('contract-status');
const names = {total:'보증금(매매대금)',totalWords:'한글 금액',down:'계약금',middle:'중도금',balance:'잔금',rent:'월세',signed:'계약일',middleDate:'중도금일',balanceDate:'잔금일',start:'임대 시작일',end:'임대 종료일'};
let entry = null, found = [], shown = [], turn = 0;

function clearResults() {
  byId('contract-results').hidden = true;
  shown = [];
}

function showEntry() {
  byId('contract-read').hidden = !entry;
  byId('contract-read-list').replaceChildren(...Object.entries(names).filter(([key]) => entry?.[key]).flatMap(([key,name]) => {
    const term = document.createElement('dt'), value = document.createElement('dd');
    term.textContent = name;
    value.textContent = entry[key];
    return [term,value];
  }));
}

function check() {
  clearResults();
  if (!entry && !notes.value.trim()) {
    status.textContent = 'PDF를 고르거나 특약을 붙여 넣어 주세요.';
    return;
  }
  shown = [...(entry ? [...checkContract(kind.value,entry),...found] : []),...checkNotes(kind.value,notes.value)]
    .sort((a,b) => (b.level==='fix')-(a.level==='fix'));
  byId('contract-findings').replaceChildren(...shown.map(findingRow));
  byId('contract-summary').textContent = shown.length ? `확인할 곳이 ${shown.length}군데 있습니다.` : '정해 둔 항목에서는 걸린 것이 없습니다. 특약은 직접 끝까지 읽어 주세요.';
  byId('contract-copy').hidden = !shown.length;
  byId('contract-copied').textContent = '';
  byId('contract-results').hidden = false;
  byId('contract-results-title').focus();
}

function reset(keepFile = false) {
  turn++;
  entry = null;
  found = [];
  notes.value = '';
  status.textContent = '';
  if (!keepFile) byId('contract-file').value = '';
  showEntry();
  clearResults();
}

async function readFile(event) {
  const file = event.target.files[0];
  if (!file) return;
  reset(true);
  const mine = turn;
  const say = text => {if (mine===turn) status.textContent = text;};
  if (file.size>15*1024*1024) return say('파일이 너무 큽니다. 특약을 붙여 넣어 주세요.');
  say('이 기기에서 읽고 있습니다.');
  try {
    const [{textPieces},{readEntry,readNotes}] = await Promise.all([import('../jamsilsari/js/contractPdf.mjs'),import('../jamsilsari/js/contractReader.mjs')]);
    const pieces = await textPieces(new Uint8Array(await file.arrayBuffer()));
    if (mine!==turn) return;
    if (!pieces.length) return say('글자가 없는 PDF입니다. 사진이나 스캔한 계약서는 읽지 못합니다. 특약을 붙여 넣어 주세요.');
    const read = readEntry(pieces);
    if (read.readable) {
      entry = read.entry;
      found = read.found;
      kind.value = read.type;
    }
    notes.value = readNotes(pieces);
    showEntry();
    if (!entry && !notes.value) return say('계약서 내용을 찾지 못했습니다. 특약을 붙여 넣어 주세요.');
    say(notes.value ? '읽은 내용을 아래에 넣었습니다. 계약서와 다르면 고친 뒤 다시 확인해 주세요.' : '금액과 날짜만 읽었습니다. 특약은 붙여 넣어 주세요.');
    check();
  } catch (error) {
    say(error?.name==='PasswordException' ? '비밀번호가 걸린 PDF입니다.' : '이 PDF를 열지 못했습니다. 특약을 붙여 넣어 주세요.');
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(findingsText('계약서에서 확인할 곳',shown));
    byId('contract-copied').textContent = '복사했습니다.';
  } catch {
    byId('contract-copied').textContent = '복사하지 못했습니다.';
  }
}

async function boot() {
  const user = await getCurrentSessionUser();
  if (user?.app_metadata?.role !== 'admin') {
    if (user) await signOutAdmin();
    location.replace('login.html');
    return;
  }
  mountAdminNav(document.querySelector('[data-admin-navigation]'), {
    async onLogout() {
      await signOutAdmin();
      location.replace('login.html');
    },
  });
  byId('contract-file').addEventListener('change',readFile);
  byId('contract-check').addEventListener('click',check);
  byId('contract-clear').addEventListener('click',() => reset());
  byId('contract-copy').addEventListener('click',copy);
  notes.addEventListener('input',clearResults);
  kind.addEventListener('change',clearResults);
  window.addEventListener('pagehide',() => reset());
  byId('contract-form').hidden = false;
}

boot().catch(() => location.replace('login.html'));
