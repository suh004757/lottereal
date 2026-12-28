import {$,el,requireResult} from './shared.mjs';

function card({dong,home_type,deal_type,area_band,deal_month}) {
  const item = el('li');
  const [year,month] = deal_month.split('-');
  const heading = el('h3',`${dong} ${home_type}`);
  const date = el('time',`${year}년 ${Number(month)}월`,{datetime:`${year}-${month}`});
  item.append(heading,el('p',deal_type));
  if (area_band) item.append(el('p',area_band));
  item.append(date);
  return item;
}

export async function showBrokeredHomes(getClient) {
  const section = $('#brokered-homes'), list = $('#brokered-home-list');
  if (!section || !list) return;
  try {
    const client = await getClient();
    const rows = await requireResult(client.rpc('pf_public_brokered_homes'));
    if (!Array.isArray(rows) || !rows.length) return;
    const fragment = document.createDocumentFragment();
    for (const row of rows) fragment.append(card(row));
    list.replaceChildren(fragment);
    section.hidden = false;
  } catch { /* Cases are optional; never interrupt the active listings. */ }
}
