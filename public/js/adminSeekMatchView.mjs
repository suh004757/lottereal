import {seekSummary} from '../jamsilsari/js/seekModel.mjs';
import {listingMatchable, matchDetails, matchPrice, matchSeekListing, partitionSeekMatches} from './adminSeekMatch.mjs';

export const SEEK_STATUSES = {new:'새 접수',contacted:'연락함',searching:'찾는 중',done:'끝남'};

function el(tag,text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}
function button(label) {
  const node = el('button',label);
  node.type = 'button';
  node.className = 'admin-btn admin-btn--ghost';
  return node;
}
function disclosure(label,render) {
  const trigger = button(label), panel = el('div');
  panel.hidden = true;
  trigger.setAttribute('aria-expanded','false');
  trigger.addEventListener('click',() => {
    panel.hidden = !panel.hidden;
    trigger.setAttribute('aria-expanded',String(!panel.hidden));
    if (!panel.hidden && !panel.childElementCount) render(panel);
  });
  return [trigger,panel];
}
function list(matches, render) {
  const ul = el('ul');
  ul.className = 'admin-listing-cards joint-ledger__list';
  for (const match of matches) {
    const row = el('li'); row.className = 'joint-ledger__card';
    render(row,match);
    ul.append(row);
  }
  return ul;
}

export function showSeekListingMatches(host,seek,listings,loadFacts) {
  const {exact,near} = partitionSeekMatches(listings,listing => matchSeekListing(seek,listing));
  const print = (panel,matches) => panel.append(list(matches,(card,{item,reasons}) => {
    const content = el('div');
    const why = el('p',[...reasons,...matchDetails(seek)].join(', '));
    content.append(el('strong',item.row.title || '이름 없는 매물'),el('p',matchPrice(item)),
      el('p',item.address || item.complex || item.dong),why);
    card.append(content);
    if (matchDetails(seek).length) loadFacts?.(item.row.id).then(facts => {
      why.textContent = [...reasons,...matchDetails(seek,facts)].join(', ');
    }).catch(() => { /* Keep the explicit confirmation-needed labels. */ });
  }));
  host.replaceChildren(...(exact.length ? disclosure(`맞는 매물 ${exact.length}건`,panel => print(panel,exact)) : [el('p','맞는 매물 없음')]));
  if (near.length) host.append(...disclosure(`확인해 볼 매물 ${near.length}건`,panel => print(panel,near)));
}

export function mountListingSeekMatches(item,{load,loadFacts,markContacted}) {
  const [trigger,panel] = disclosure('맞는 손님 보기',async host => {
    const message = el('p','불러오는 중…'); message.setAttribute('role','status');
    host.append(message);
    async function render() {
      host.replaceChildren(message);
      message.textContent = '불러오는 중…';
      try {
        const {listing,seeks} = listingMatchable(item) ? await load(item.id) : {};
        const {exact,near} = listing ? partitionSeekMatches(seeks,seek => matchSeekListing(seek,listing)) : {exact:[],near:[]};
        if (!host.isConnected || message.parentElement !== host) return;
        message.textContent = exact.length ? `맞는 손님 ${exact.length}명` : '맞는 손님 없음';
        const facts = (exact.length || near.length) ? loadFacts?.(item.id).catch(() => ({})) : null;
        const print = matches => list(matches,(card,{item:seek,reasons}) => {
          const summary = seekSummary(seek), content = el('div');
          const phone = el('a',seek.phone);
          if (/^0\d{8,10}$/.test(seek.phone)) {phone.href = `tel:${seek.phone}`; phone.className = 'admin-btn admin-btn--ghost';}
          const status = el('p',`진행 상태: ${SEEK_STATUSES[seek.status]}`);
          status.tabIndex = -1;
          const why = el('p',[...reasons,...matchDetails(seek)].join(', '));
          content.append(el('strong',`${summary.type} ${summary.places}`),el('p',summary.price));
          if (summary.details) content.append(el('p',summary.details));
          content.append(why,status,phone); card.append(content);
          facts?.then(value => {why.textContent = [...reasons,...matchDetails(seek,value)].join(', ');});
          if (seek.status === 'contacted') return;
          const action = button('연락함으로 바꾸기');
          const feedback = el('p'); feedback.setAttribute('role','status');
          action.addEventListener('click',async () => {
            action.disabled = true;
            feedback.textContent = '';
            try {
              await markContacted(seek.id);
              status.textContent = `진행 상태: ${SEEK_STATUSES.contacted}`;
              status.focus(); action.remove();
            } catch {
              feedback.textContent = '변경을 확인하지 못했습니다. 다시 시도해 주세요.';
              action.disabled = false;
            }
          });
          content.append(action,feedback);
        });
        if (exact.length) host.append(print(exact));
        if (near.length) host.append(el('strong',`확인해 볼 손님 ${near.length}명`),print(near));
      } catch {
        if (!host.isConnected || message.parentElement !== host) return;
        message.textContent = '맞는 손님을 불러오지 못했습니다.';
        const retry = button('다시 시도'); retry.addEventListener('click',render); host.append(retry);
      }
    }
    await render();
  });
  panel.className = 'admin-listing-seek-panel';
  trigger.dataset.seekMatch = '';
  trigger.addEventListener('click',() => {if (panel.hidden) panel.replaceChildren();});
  // The panel is outside the card's narrow action column. Closing the card menu
  // also closes the panel and removes its contact links from the visible view.
  return {trigger,panel,close() {
    if (!panel.hidden) trigger.click();
    panel.replaceChildren();
  }};
}
