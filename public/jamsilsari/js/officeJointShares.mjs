import {el} from './shared.mjs';
import {formatManwonAmount} from '../../js/utils/propertyPrice.mjs';

const TRADES = {sale:'매매',jeonse:'전세',monthly:'월세'};
const STATUS = {checking:'확인 중',available:'소개 가능',closed:'거래 끝'};
const day = value => new Date(`${value}T00:00:00+09:00`).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric'});

export function sharedPrice(row) {
  if (row.transaction_type === 'monthly') return `보증금 ${formatManwonAmount(row.deposit) || '없음'}, 월세 ${formatManwonAmount(row.monthly_rent)}`;
  return formatManwonAmount(row.transaction_type === 'sale' ? row.sale_price : row.deposit);
}

// Listings this office gave us. Nothing is drawn while there are none.
export function officeJointShares({rows,canAnswer,controls,answer}) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const section = el('section',null,{class:'office-requests','aria-labelledby':'joint-shares-heading'}), list = el('ul',null,{class:'office-ledger'});
  section.append(el('h2','롯데부동산과 함께 중개하는 매물',{id:'joint-shares-heading'}),
    el('p','우리 사무소가 롯데부동산에 준 매물이에요. 맞다고 답하면 지금 상태를 여기에서 볼 수 있어요.',{class:'fine'}),list);
  for (const row of rows) {
    const item = el('li'), head = el('p',null,{class:'office-title'}), result = el('p',null,{role:'status',tabindex:'-1'});
    const ours = row.answer === 'ours', badge = el('span',ours ? STATUS[row.status] ?? '확인 중' : '확인해 주세요',{class:'badge'});
    head.append(el('strong',`${row.neighborhood} ${TRADES[row.transaction_type] ?? ''} ${sharedPrice(row)}`),badge);
    item.append(head,el('p',`${day(row.received_on)}에 주셨어요.${ours && row.area ? ` 전용 ${Number(row.area)}㎡.` : ''}`));
    if (ours && row.listing_id) item.append(el('a','손님이 보는 화면',{href:`listing.html?id=${encodeURIComponent(row.listing_id)}`,class:'button'}));
    if (!ours && !canAnswer) item.append(el('p','대표나 소속공인중개사가 답해 주세요.'));
    if (!ours && canAnswer) {
      const buttons = el('div',null,{class:'actions'});
      const pick = (label,yes,after,classes) => {
        const node = el('button',label,{type:'button',class:classes});
        node.addEventListener('click',() => answer(row,yes,result,() => {
          buttons.remove(); badge.textContent = yes ? '확인함' : '아님'; result.textContent = after; result.focus();
        }));
        controls.push(node); buttons.append(node);
      };
      pick('우리가 준 매물이 맞아요',true,'확인했어요. 화면을 새로 열면 지금 상태가 보여요.','button primary');
      pick('우리 매물이 아니에요',false,'알려 주셔서 고마워요. 이 매물은 더 보이지 않아요.','button');
      item.append(buttons);
    }
    item.append(result);
    list.append(item);
  }
  return section;
}
