import {$,el,requireResult} from './shared.mjs';

export function brokeredHomeCard({dong,home_type,deal_type,area_band,deal_month}) {
  const item = el('li');
  const [year,month] = deal_month.split('-');
  const heading = el('h3',`${dong} ${home_type}`);
  const date = el('time',`${year}년 ${Number(month)}월 계약`,{datetime:`${year}-${month}`});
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
    list.replaceChildren(...rows.slice(0,6).map(brokeredHomeCard));
    const more = $('#brokered-homes-more',section);
    more.hidden = rows.length <= 6;
    more.onclick = () => {
      const cards = rows.slice(6).map(brokeredHomeCard);
      list.append(...cards);
      more.setAttribute('aria-expanded','true');
      more.hidden = true;
      cards[0].tabIndex = -1;
      cards[0].focus();
    };
    section.hidden = false;
  } catch { /* Cases are optional; never interrupt the active listings. */ }
}
