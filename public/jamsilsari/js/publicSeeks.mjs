import {$,el,link,requireResult} from './shared.mjs';
import {publicSeek} from './seekModel.mjs';

function card(row) {
  const item = el('li',null,{class:'want'});
  item.append(el('p',row.transaction_type,{class:'want-type'}),el('h3',row.places.join(', ')),el('p',row.price,{class:'want-price'}));
  if (row.details) item.append(el('p',row.details,{class:'want-more'}));

  item.append(link('맞는 집이 있어요',`request.html?seek=${encodeURIComponent(row.id)}`));
  return item;
}
export async function showPublicSeeks(getClient) {
  const section = $('#public-seeks'), list = $('#public-seek-list');
  if (!section || !list) return;
  try {
    const client = await getClient();
    const input = await requireResult(client.rpc('pf_public_seeks'));
    const rows = Array.isArray(input) ? input.map(publicSeek).filter(Boolean).slice(0,6) : [];
    if (rows.length < 3) return;
    $('#public-seeks-title').textContent = '이런 집을 구하고 있어요';
    section.querySelector('.want-invite p').textContent = '집을 가지고 계시면 맞는 조건에 답해 주세요.';
    section.querySelector('.want-invite').classList.remove('want-empty');
    section.classList.add('has-wants');list.replaceChildren(...rows.map(card));list.hidden = false;
  } catch { /* The visible fallback is the intentional unavailable/under-3 state. */ }
}
