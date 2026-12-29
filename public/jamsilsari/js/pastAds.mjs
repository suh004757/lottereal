import {$,el,link,requireResult} from './shared.mjs';

const TYPES = ['월세','전세','매매','단기임대'];
const FIRST = 6;

// One entry per dong and deal type, so visitors see what kinds of homes we advertised rather than a tally.
// The first entries come from different dongs: busy dongs lead, then their next kinds follow.
export function pastAdKinds(rows) {
  const dongs = new Map();
  for (const {dong,deal_type,advertised_month} of rows) {
    if (!dongs.has(dong)) dongs.set(dong,{ads:0,kinds:new Map()});
    const entry = dongs.get(dong), kind = entry.kinds.get(deal_type) ?? {dong,deal_type,ads:0,latest:''};
    entry.ads++; kind.ads++;
    if (advertised_month > kind.latest) kind.latest = advertised_month;
    entry.kinds.set(deal_type,kind);
  }
  return [...dongs.values()].flatMap(({ads,kinds}) => [...kinds.values()]
    .sort((a,b) => b.ads-a.ads || a.deal_type.localeCompare(b.deal_type,'ko'))
    .map((kind,rank) => ({...kind,rank,dongAds:ads})))
    .sort((a,b) => a.rank-b.rank || b.dongAds-a.dongAds || a.dong.localeCompare(b.dong,'ko'))
    .map(({dong,deal_type,latest}) => ({dong,deal_type,latest}));
}

const DRAWINGS = {
  월세:['M12 44V14h24v30','M18 21h4M26 21h4M18 28h4M26 28h4M21 44v-8h6v8'],
  전세:['M10 44V20l14-9 14 9v24','M17 25h5M26 25h5M17 32h5M26 32h5M21 44v-6h6v6'],
  매매:['M8 25 24 11l16 14','M12 22v22h24V22M20 44V32h8v12'],
  단기임대:['M11 44V12h18v32M29 22h9v22','M16 19h3M21 19h3M16 26h3M21 26h3M16 33h3M21 33h3M33 29h1M33 36h1'],
};
function drawing(type) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns,'svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 48 48','aria-hidden':'true',focusable:'false'})) svg.setAttribute(key,value);
  for (const d of [...(DRAWINGS[type] ?? DRAWINGS.월세),'M5 44h38']) {
    const path = document.createElementNS(ns,'path');path.setAttribute('d',d);svg.append(path);
  }
  return svg;
}
function card({dong,deal_type,latest}) {
  const [year,month] = latest.split('-');
  const item = el('li'), picture = el('div',null,{class:'past-ad-picture'}), body = el('div'), when = el('p');
  picture.append(drawing(deal_type),el('span','사진 비공개'));
  when.append(el('time',`${year}년 ${Number(month)}월`,{datetime:`${year}-${month}`}),'까지 광고');
  body.append(el('h3',`${dong} ${deal_type}`),when,
    link(`${dong} ${deal_type} 구하기`,`seek.html?${new URLSearchParams({from:'jamsilsari',type:deal_type,place:dong})}`));
  item.append(picture,body);
  return item;
}

export async function showPastAds(getClient) {
  const section = $('#past-ads'), list = $('#past-ad-list'), more = $('#past-ads-more'), tabs = $('#past-ad-types');
  if (!section || !list || !more || !tabs) return;
  try {
    const client = await getClient();
    const rows = await requireResult(client.rpc('pf_public_past_ads'));
    if (!Array.isArray(rows) || !rows.length) return;
    const kinds = pastAdKinds(rows), types = TYPES.filter(type => kinds.some(kind => kind.deal_type === type));
    const show = (type,all = false) => {
      const matches = kinds.filter(kind => !type || kind.deal_type === type);
      list.replaceChildren(...matches.slice(0,all ? undefined : FIRST).map(card));
      more.hidden = all || matches.length <= FIRST;
      more.onclick = () => {show(type,true);list.children[FIRST].querySelector('a').focus();};
      for (const button of tabs.children) button.setAttribute('aria-pressed',String(button.dataset.type === type));
    };
    tabs.replaceChildren(...['',...types].map(type => {
      const button = el('button',type || '전체',{type:'button','data-type':type});
      button.addEventListener('click',() => show(type));
      return button;
    }));
    tabs.hidden = types.length < 2;
    show('');
    section.hidden = false;
  } catch { /* Advertisement history is optional; keep active listings available. */ }
}
