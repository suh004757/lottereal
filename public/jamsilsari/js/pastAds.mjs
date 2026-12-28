import {$,el,requireResult} from './shared.mjs';

const TYPES = ['월세','전세','매매','단기임대'];

export function groupPastAds(rows) {
  const groups = new Map();
  for (const {dong,deal_type,advertised_month} of rows) {
    if (!groups.has(dong)) groups.set(dong,[]);
    groups.get(dong).push({deal_type,advertised_month});
  }
  return [...groups].map(([dong,ads]) => ({dong,ads:ads.sort((a,b) =>
    b.advertised_month.localeCompare(a.advertised_month) || a.deal_type.localeCompare(b.deal_type,'ko'))}))
    .sort((a,b) => b.ads.length-a.ads.length || a.dong.localeCompare(b.dong,'ko'));
}

function district({dong,ads}) {
  const item = el('li');
  const details = el('details');
  const counts = TYPES.filter(type => type !== '단기임대' || ads.some(ad => ad.deal_type === type))
    .map(type => `${type} ${ads.filter(ad => ad.deal_type === type).length}`).join(', ');
  const summary = el('summary');
  summary.append(el('strong',`${dong} ${ads.length}건`),el('span',counts));
  const list = el('ul',null,{'aria-label':`${dong} 광고한 달과 거래 형태`});
  for (const {deal_type,advertised_month} of ads) {
    const [year,month] = advertised_month.split('-');
    const entry = el('li');
    entry.append(el('time',`${year}년 ${Number(month)}월 광고`,{datetime:`${year}-${month}`}),el('span',deal_type));
    list.append(entry);
  }
  details.append(summary,list);
  item.append(details);
  return item;
}

export async function showPastAds(getClient) {
  const section = $('#past-ads'), list = $('#past-ad-list'), more = $('#past-ads-more');
  if (!section || !list || !more) return;
  try {
    const client = await getClient();
    const rows = await requireResult(client.rpc('pf_public_past_ads'));
    if (!Array.isArray(rows) || !rows.length) return;
    const groups = groupPastAds(rows);
    list.replaceChildren(...groups.slice(0,6).map(district));
    more.hidden = groups.length <= 6;
    more.onclick = () => {
      const districts = groups.slice(6).map(district);
      list.append(...districts);
      more.hidden = true;
      districts[0].querySelector('summary').focus();
    };
    section.hidden = false;
  } catch { /* Advertisement history is optional; keep active listings available. */ }
}
