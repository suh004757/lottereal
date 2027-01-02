// Admin "입주 일정" panel: add or remove leased date ranges for one listing.
// The public calendar and move-in text read the same table, so a change here
// shows up on the listing pages on the next page load.
import {
  addUnavailablePeriod,
  deleteUnavailablePeriod,
  listUnavailablePeriods
} from './services/backendAdapter.js';
import { refreshAdminSession } from './services/authService.js';
import { formatAvailability, nextAvailableDate, seoulToday, toDayNumber } from './utils/shortStayAvailability.mjs';
import { renderCalendarMonths } from './shortStayCalendarView.mjs';
import { LEASE_TERMS, describeQuote, quoteLease } from './utils/leaseQuote.mjs';

const panel = document.getElementById('availabilityPanel');
const title = document.getElementById('availabilityTitle');
const calendarEl = panel?.querySelector('[data-availability-calendar]');
const listEl = panel?.querySelector('[data-availability-list]');
const form = document.getElementById('availabilityForm');
const message = document.getElementById('availabilityMessage');

let activeListing = null;
let periods = [];
let loadGeneration = 0;
let panelGeneration = 0;
const writing = new Set();
const uncertainAdds = new Set();

function syncWriteControls() {
  if (!form) return;
  const busy = writing.has(activeListing?.id);
  form.querySelector('[type="submit"]').disabled = busy;
  form.elements.startsOn.readOnly = form.elements.endsOn.readOnly = busy;
}

function setMessage(text = '', status = 'info') {
  if (!message) return;
  message.textContent = text;
  message.dataset.status = status;
  message.hidden = !text;
}

function selectedDates() {
  return [form?.elements.startsOn.value, form?.elements.endsOn.value].filter(Boolean);
}

function onDayClick(date) {
  if (!form || writing.has(activeListing?.id)) return;
  const { startsOn, endsOn } = form.elements;
  // First click (or a click before the chosen start) sets 입주일; the next sets 퇴실일.
  if (!startsOn.value || endsOn.value || toDayNumber(date) < toDayNumber(startsOn.value)) {
    startsOn.value = date;
    endsOn.value = '';
  } else {
    endsOn.value = date;
  }
  render();
}

function render() {
  const today = seoulToday();
  if (calendarEl) {
    renderCalendarMonths(calendarEl, { periods, today, locale: 'ko', months: 3, onDayClick, selected: selectedDates() });
  }
  if (!listEl) return;
  listEl.replaceChildren();
  const summary = document.createElement('li');
  summary.textContent = `매물 페이지 표시: ${formatAvailability(nextAvailableDate(periods, today, LEASE_TERMS.minDays), today, 'ko', 'long')}`;
  listEl.appendChild(summary);
  const [startsOn, endsOn] = selectedDates();
  // Extensions can be shorter than a week, so the admin quote has no minimum.
  const quote = endsOn ? quoteLease(startsOn, endsOn, { minDays: 1 }) : null;
  if (quote?.ok) {
    const amount = document.createElement('li');
    amount.textContent = `선택 기간 금액: ${describeQuote(quote)} (보증금·청소비·공과금 제외)`;
    listEl.appendChild(amount);
  }
  periods.forEach((period) => {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${period.starts_on} ~ ${period.ends_on}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'admin-btn admin-btn--ghost';
    remove.textContent = '삭제';
    remove.disabled = writing.has(activeListing?.id);
    remove.addEventListener('click', () => removePeriod(period.id));
    li.append(label, remove);
    listEl.appendChild(li);
  });
}

async function loadPeriods() {
  if (!activeListing) return;
  const generation = ++loadGeneration;
  try {
    const rows = await listUnavailablePeriods(activeListing.id);
    if (generation !== loadGeneration) return;
    periods = rows;
    render();
  } catch (err) {
    console.error('입주 일정 불러오기 실패', err);
    if (generation === loadGeneration) setMessage('입주 일정을 불러오지 못했습니다.', 'error');
  }
}

function rejected(error) {
  // A database validation or permission error means the statement did not run or was rolled back.
  return /^(22|23|42)[0-9A-Z]{3}$/.test(error?.code ?? '');
}

async function writePeriod({work,confirmed,done,retry,unknown,onSaved,onUnknown}) {
  const id = activeListing?.id;
  if (!id || writing.has(id)) return;
  const view = panelGeneration;
  const current = () => view === panelGeneration;
  writing.add(id);
  syncWriteControls();
  for (const button of listEl?.querySelectorAll('button') ?? []) button.disabled = true;
  setMessage('입주 일정을 반영하는 중입니다.');
  try {
    try { await refreshAdminSession(); }
    catch { if (current()) setMessage(retry, 'error'); return; }
    try { await work(id); }
    catch (error) {
      if (rejected(error)) { if (current()) setMessage(retry, 'error'); return; }
      const rows = await listUnavailablePeriods(id).catch(() => null);
      if (!rows) {
        onUnknown?.();
        if (current()) setMessage(unknown, 'error');
        return;
      }
      if (!confirmed(rows)) { if (current()) setMessage(retry, 'error'); return; }
    }
    if (current()) {
      onSaved?.();
      setMessage(done, 'success');
    }
    if (activeListing?.id === id) await loadPeriods();
  } finally {
    writing.delete(id);
    if (activeListing?.id === id) {
      syncWriteControls();
      if (!current()) await loadPeriods();
      else render();
    }
  }
}

function removePeriod(id) {
  return writePeriod({work:() => deleteUnavailablePeriod(id),confirmed:rows => !rows.some(row => row.id === id),
    done:'기간을 삭제했습니다.',retry:'기간을 삭제하지 못했습니다. 다시 시도해 주세요.',
    unknown:'삭제 결과를 확인하지 못했습니다. 입주 일정을 다시 열어 확인해 주세요.'});
}

async function submitPeriod(event) {
  event.preventDefault();
  if (!activeListing || !form || writing.has(activeListing.id)) return;
  const startsOn = form.elements.startsOn.value;
  const endsOn = form.elements.endsOn.value;
  if (!startsOn || !endsOn || toDayNumber(endsOn) < toDayNumber(startsOn)) {
    setMessage('퇴실일은 입주일과 같거나 그 뒤여야 합니다.', 'error');
    return;
  }
  const key = `${activeListing.id}/${startsOn}/${endsOn}`;
  const confirmed = rows => rows.some(row => row.starts_on === startsOn && row.ends_on === endsOn);
  await writePeriod({
    async work(id) {
      // The last try may have been saved without an answer: look first, and send again only if it is not there.
      if (uncertainAdds.has(key)) {
        const saved = confirmed(await listUnavailablePeriods(id));
        uncertainAdds.delete(key);
        if (saved) return;
      }
      await addUnavailablePeriod(id, startsOn, endsOn);
    },
    confirmed,
    done:'기간을 추가했습니다. 매물 페이지에 바로 반영됩니다.',retry:'기간을 추가하지 못했습니다. 다시 시도해 주세요.',
    unknown:'저장됐는지 확인하지 못했습니다. 잠시 후 다시 눌러 주세요.',
    onSaved:() => form.reset(),onUnknown:() => uncertainAdds.add(key)});
}

export function openAvailabilityPanel(listing) {
  if (!panel || !listing?.id) return;
  panelGeneration += 1;
  activeListing = listing;
  periods = [];
  form?.reset();
  setMessage('');
  if (title) title.textContent = `입주 일정 · ${listing.title || ''}`;
  panel.hidden = false;
  syncWriteControls();
  render();
  loadPeriods();
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function bindAvailabilityPanel() {
  form?.addEventListener('submit', submitPeriod);
  form?.addEventListener('change', render);
  document.getElementById('closeAvailabilityPanel')?.addEventListener('click', () => {
    activeListing = null;
    panelGeneration += 1;
    loadGeneration += 1;
    if (panel) panel.hidden = true;
  });
}
