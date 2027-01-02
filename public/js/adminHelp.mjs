const GUIDE_STORAGE_KEY = 'lr-admin-guide-seen-v2';

const GUIDE_STEPS = [
  {
    title: '오늘 할 일',
    body: '급한 일이 있는 이유를 읽고 버튼을 누르면 해당 화면으로 갑니다. 메뉴는 하는 일로 나뉩니다. 집은 [매물], 사람은 [손님], 서류 확인은 [업무 도구]에 있습니다. 휴대폰에서는 나머지 메뉴가 [전체]에 있습니다.'
  },
  {
    title: '매물 올리기',
    body: '어느 화면에서든 파란 [매물 올리기]를 누릅니다. 다섯 단계는 순서대로 채우지 않아도 됩니다. 남은 필수 칸을 보고 마지막 단계에서 올립니다.'
  },
  {
    title: '문의한 손님',
    body: '[손님]에서 새로 온 것부터 열어 전화하고, 확인함으로 바꾼 뒤 우리끼리 보는 메모를 남깁니다.'
  },
  {
    title: '거래가 끝났을 때',
    body: '우리 매물에서 그 집의 [거래 완료]를 누르면 사이트에서 바로 내려갑니다. 기록은 남고 잘못 눌렀으면 다시 공개할 수 있습니다.'
  }
];

const HELP_BY_SCREEN = {
  dashboard: {
    title: '오늘 할 일',
    summary: '지금 먼저 처리해야 할 관리자 업무를 확인하는 곳입니다.',
    steps: ['위에서부터 봅니다. 파란 글자는 손님 일인지, 매물 일인지 알려 줍니다.', '항목을 누르면 그 일만 모아 봅니다.', '처리를 마친 뒤 오늘 할 일로 돌아와 남은 건을 확인합니다.'],
    caution: '불러오지 못함은 0건이 아니므로 다시 확인해야 합니다.'
  },
  properties: {
    title: '우리 매물',
    summary: '올린 매물을 손님이 보는 곳별로 나눠 보여 줍니다. 집과 단기임대는 잠실살이, 사옥은 롯데부동산에 보입니다.',
    steps: ['[매물 올리기]를 눌러 새 매물 정보를 적습니다.', '[수정]으로 내용을 고칩니다. 가격만 바꿀 때는 [더보기 → 가격 바꾸기]가 빠릅니다.', '거래가 끝나면 [더보기 → 거래 완료]를 누릅니다.', '[손님에게 안 보임]에 있는 매물은 어느 목록에도 나오지 않습니다. 잠실살이에 올리거나 거래 완료로 바꿉니다.', '저장 결과가 불확실하면 목록에서 같은 매물이 한 건인지 확인합니다.'],
    caution: '[더보기 → 맞는 손님 보기]에서 전화할 수 있습니다. 문자는 자동으로 보내지 않습니다. 사진과 입력값을 확인하기 전에는 같은 내용을 다시 올리지 마세요.'
  },
  inquiries: {
    title: '손님',
    summary: '문의한 손님과 집 구하는 손님, 집 보기 약속을 한곳에서 보는 곳입니다.',
    steps: ['[새로 온 것]부터 엽니다. 구분 칸에서 문의인지 집 구함인지 알 수 있습니다.', '[전화하기]로 연락합니다.', '상태를 바꾸고 필요하면 메모나 확인 결과를 남깁니다.', '시험 삼아 남긴 문의는 글을 열고 맨 아래 [문의 지우기]로 지웁니다.'],
    caution: '지운 문의는 되돌릴 수 없습니다. 우리끼리 보는 메모에도 불필요한 개인정보를 적지 마세요.'
  },
  reports: {
    title: '시장 글',
    summary: '공개된 시장 글의 상태를 확인하는 곳입니다.',
    steps: ['목록에서 제목과 올린 날, 상태를 확인합니다.', '[글 보기]로 공개 내용을 확인합니다.', '초안은 손님에게 보이지 않습니다.'],
    caution: '틀린 내용을 찾으면 글 제목을 적어 사이트 담당자에게 알려 주세요.'
  },
  'pf-metrics': {
    title: '성과',
    summary: '광고비와 계약 성과를 월별로 확인하는 곳입니다.',
    steps: ['이번 달 광고비와 계약 수를 먼저 확인합니다.', '최근 6개월의 광고비와 계약 수를 각각 비교합니다.', '[이번 달 숫자 적기]를 열어 한 달에 한 번 값을 적습니다. 지난달을 고를 수도 있습니다.'],
    caution: '입력 없음과 0은 뜻이 다르므로 구분해서 확인하세요.'
  },
  'pf-requests': {
    title: '집 내놓기 요청',
    summary: '손님이 보낸 집 내놓기 요청을 확인하는 곳입니다.',
    steps: ['빨간 새 요청부터 제목을 눌러 엽니다.', '[전화하기]로 집주인과 통화해 주소와 가격을 확인합니다.', '[매물로 만들기]를 누르면 적힌 내용이 매물 양식에 채워집니다.'],
    caution: '통화로 확인하기 전에는 매물을 공개하지 마세요.'
  },
  'pf-contracts': {
    title: '계약 관리',
    summary: '계약과 회원 초대 연결을 관리하는 곳입니다.',
    steps: ['계약 대상을 확인합니다.', '초대할 회원과 계약 정보를 다시 확인합니다.', '연결 결과를 계약 목록에서 확인합니다.'],
    caution: '계약 기능은 아직 사용할 수 없으며 초대 링크는 자동 발송되지 않습니다.'
  },
  'pf-intake': {
    title: '전화·방문 접수',
    summary: '전화나 방문으로 받은 요청을 정리하는 곳입니다.',
    steps: ['받은 요청의 내용을 확인합니다.', '연락처와 매물 정보를 확인합니다.', '처리할 요청을 우리 매물 등록으로 이어갑니다.'],
    caution: '전화·방문 접수 기능은 아직 사용할 수 없습니다.'
  },
  'pf-offices': {
    title: '함께하는 중개사무소',
    summary: '함께 게시하는 중개사무소를 확인하는 곳입니다.',
    steps: ['등록증과 대표자를 확인하고 [사무소 등록]을 누릅니다.', '서울부동산정보광장에서 본 등록 상태를 기록하고 활동으로 바꿉니다.', '초대할 사람의 이름과 역할을 관청 직원 명단에서 찾아보고, 사무소 대표에게도 확인합니다. 명단에 없거나 다르면 초대하지 않습니다.', '[초대 링크 만들기]로 만든 링크를 그 사무소에 직접 전달합니다.'],
    caution: '등록 상태를 확인한 지 7일이 지나면 그 사무소는 새 매물을 올릴 수 없습니다. 다시 확인해 주세요.'
  },
  'pf-member-queue': {
    title: '확인이 필요한 매물',
    summary: '신고나 계약 통보로 멈춘 회원 매물을 확인하는 곳입니다.',
    steps: ['확인이 필요한 이유를 읽습니다.', '계약 여부와 현재 매물 상태를 확인합니다.', '확인 결과에 맞는 처리를 선택합니다.'],
    caution: '로그인하지 않은 사람의 신고는 매물이 내려가지 않은 채 여기에 뜹니다. 하루 안에 확인하고, 거래가 끝났거나 거짓인 게 분명하면 바로 [임시 중단]을 누르세요. 계약 체결 통보를 받은 매물은 3일 안에 광고를 내려야 합니다.'
  }
};

const ECONTRACT_GUIDES = [
  ['우리 사무소용: 계약서 쓰기부터 마지막 서명까지', 'econtract-staff-guide.pdf'],
  ['손님에게 보낼 것: 휴대폰으로 서명하기', 'econtract-guide.pdf'],
  ['공동중개 사무소에 보낼 것', 'econtract-office-guide.pdf'],
  ['세입자에게 보낼 것: 전세, 월세 계약 안내', 'lease-guide.pdf'],
  ['사고파는 분에게 보낼 것: 매매 계약 안내', 'trade-guide.pdf'],
  ['집주인에게 보낼 것: 세놓기 안내', 'landlord-guide.pdf'],
  ['국토교통부 공식 매뉴얼(187쪽, 화면 사진 있음)', 'https://irts.molit.go.kr/dist/data/manual.pdf'],
];

export function storageHasSeenGuide(storage = globalThis.localStorage) {
  try {
    return storage.getItem(GUIDE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberGuideSeen(storage = globalThis.localStorage) {
  try {
    storage.setItem(GUIDE_STORAGE_KEY, '1');
  } catch {
    // Storage may be disabled. Help remains usable for this visit.
  }
}

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function mountAdminHelp({root = document, firstVisit = false, storage = globalThis.localStorage} = {}) {
  if (!root?.body || root.querySelector('[data-admin-help-dialog]')) return null;

  const backdrop = element('div', 'admin-help-backdrop');
  backdrop.dataset.adminHelpDialog = '';
  backdrop.hidden = true;
  const panel = element('aside', 'admin-help-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'admin-help-title');
  const header = element('header', 'admin-help-header');
  const heading = element('h2', '', '도움말');
  heading.id = 'admin-help-title';
  const closeButton = element('button', 'admin-help-close', '닫기');
  closeButton.type = 'button';
  header.append(heading, closeButton);
  const body = element('div', 'admin-help-body');
  const footer = element('footer', 'admin-help-footer');
  panel.append(header, body, footer);
  backdrop.append(panel);
  root.body.append(backdrop);

  let returnFocus = null;
  let guideIndex = 0;
  let mode = 'help';

  const focusable = () => [...panel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])')];

  function close() {
    backdrop.hidden = true;
    root.body.classList.remove('admin-help-is-open');
    const target = returnFocus;
    returnFocus = null;
    target?.focus?.();
  }

  function show() {
    backdrop.hidden = false;
    root.body.classList.add('admin-help-is-open');
    closeButton.focus();
  }

  function renderGuide() {
    mode = 'guide';
    const step = GUIDE_STEPS[guideIndex];
    heading.textContent = '관리자 화면 안내';
    body.replaceChildren();
    const count = element('p', 'admin-help-step-count', `${guideIndex + 1} / ${GUIDE_STEPS.length}`);
    const title = element('h3', '', step.title);
    const copy = element('p', '', step.body);
    body.append(count, title, copy);
    footer.replaceChildren();
    const skip = element('button', 'admin-help-secondary', '건너뛰기');
    skip.type = 'button';
    skip.addEventListener('click', close);
    const controls = element('div', 'admin-help-guide-controls');
    if (guideIndex > 0) {
      const previous = element('button', 'admin-help-secondary', '이전');
      previous.type = 'button';
      previous.addEventListener('click', () => { guideIndex -= 1; renderGuide(); });
      controls.append(previous);
    }
    const next = element('button', 'admin-help-primary', guideIndex === GUIDE_STEPS.length - 1 ? '안내 마치기' : '다음');
    next.type = 'button';
    next.addEventListener('click', () => {
      if (guideIndex === GUIDE_STEPS.length - 1) close();
      else { guideIndex += 1; renderGuide(); }
    });
    controls.append(next);
    footer.append(skip, controls);
  }

  function renderHelp(key) {
    mode = 'help';
    const help = HELP_BY_SCREEN[key] || HELP_BY_SCREEN.dashboard;
    heading.textContent = `${help.title} 도움말`;
    body.replaceChildren();
    const summary = element('p', 'admin-help-summary', help.summary);
    const sequenceTitle = element('h3', '', '하는 순서');
    const list = element('ol', 'admin-help-steps');
    help.steps.forEach(step => list.append(element('li', '', step)));
    const caution = element('p', 'admin-help-caution');
    caution.append(element('strong', '', '조심할 점 '), root.createTextNode(help.caution));
    const papers = element('ul', 'admin-help-papers');
    ECONTRACT_GUIDES.forEach(([label, file]) => {
      const link = element('a', '', label);
      link.href = file.startsWith('https://') ? file : `../downloads/${file}`;
      link.target = '_blank';
      link.rel = 'noopener';
      const item = element('li');
      item.append(link);
      papers.append(item);
    });
    body.append(summary, sequenceTitle, list, caution, element('h3', '', '전자계약과 계약 안내서'), papers);
    footer.replaceChildren();
    const replay = element('button', 'admin-help-secondary', '처음 안내 다시 보기');
    replay.type = 'button';
    replay.addEventListener('click', () => { guideIndex = 0; renderGuide(); });
    footer.append(replay);
  }

  function openHelp(key, opener) {
    returnFocus = opener || root.activeElement;
    renderHelp(key);
    show();
  }

  function openGuide(opener, automatic = false) {
    returnFocus = automatic ? null : (opener || root.activeElement);
    guideIndex = 0;
    renderGuide();
    rememberGuideSeen(storage);
    show();
  }

  const targets = root.querySelectorAll('.admin-section[id], #unifiedListingEditor');
  targets.forEach(section => {
    const key = section.id === 'unifiedListingEditor' ? 'properties' : section.id.replace(/-section$/, '');
    if (!HELP_BY_SCREEN[key]) return;
    const title = section.querySelector(':scope > .admin-hero h1, :scope > .admin-section__header h1, :scope > .admin-modal__content > .admin-modal__header h2');
    if (!title || title.parentElement?.querySelector(':scope > [data-admin-help-open]')) return;
    const button = element('button', 'admin-help-open', '도움말');
    button.type = 'button';
    button.dataset.adminHelpOpen = key;
    button.addEventListener('click', () => openHelp(key, button));
    title.insertAdjacentElement('afterend', button);
    title.parentElement?.classList.add('admin-help-title-row');
  });

  closeButton.addEventListener('click', close);
  backdrop.addEventListener('mousedown', event => { if (event.target === backdrop) close(); });
  root.addEventListener('keydown', event => {
    if (backdrop.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && root.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && root.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  if (firstVisit && !storageHasSeenGuide(storage)) openGuide(null, true);

  return {close, openGuide, openHelp, get mode() { return mode; }};
}
