import {el,link,requireResult} from './shared.mjs';
import {PRIVATE_TOKEN} from './privateLink.mjs';

const PHONE = 'tel:050714025055';

export async function requestStatusEnabled(client) {
  try {
    const {data,error} = await client.rpc('pf_request_status_enabled');
    return !error && data === true;
  } catch { return false; } // The optional link must not block the established intake.
}

export function statusToken(result) {
  const token = result && !Array.isArray(result) ? result.token : null;
  return PRIVATE_TOKEN.test(token || '') ? token : null;
}

export async function submitSeek(client,payload,enabled) {
  if (!enabled) {
    await requireResult(client.rpc('pf_submit_seek',payload));
    return null;
  }
  return statusToken(await requireResult(client.rpc('pf_submit_seek_with_status',payload)));
}

const SEEK_SOURCES = ['zigbang','villa','apt'];
export const seekSource = value => SEEK_SOURCES.includes(value) ? value : null;
// Adds one to a daily total for that entrance. The total keeps no request, phone, or link.
export function countSeekSource(client,token,source) {
  if (!token || !seekSource(source)) return;
  Promise.resolve(client.rpc('pf_count_seek_source',{p_token:token,p_source:source})).catch(() => {});
}

export async function submitListingRequest(client,payload,enabled) {
  if (!enabled) {
    await requireResult(client.from('pf_listing_requests').insert(payload));
    return null;
  }
  const keys = ['transaction_type','property_type','address_text','district','price_manwon','deposit_manwon',
    'monthly_rent_manwon','available_from','area_m2','description','owner_name','owner_phone','owner_role',
    'privacy_consent','brokerage_consent','seek_public_id','complex_name'];
  const args = Object.fromEntries(keys.map(key => [`p_${key}`,payload[key] ?? null]));
  return statusToken(await requireResult(client.rpc('pf_submit_listing_request_with_status',args)));
}

export function receiptStatusLink(token) {
  if (!PRIVATE_TOKEN.test(token || '')) return null;
  const url = new URL('../status.html',import.meta.url);
  url.search = '';
  url.hash = token;
  return url.href;
}

export function appendStatusReceipt(receipt,token) {
  const href = receiptStatusLink(token);
  if (!href) return;
  const box = el('div',null,{class:'status-receipt'});
  const statusLink = link('진행 상황 보기',href,'button primary');
  const copy = el('button','링크 복사',{type:'button',class:'button'});
  const result = el('p',null,{class:'fine',role:'status'});
  copy.addEventListener('click',async () => {
    try {
      await navigator.clipboard.writeText(href);
      result.textContent = '진행 상황 링크를 복사했어요.';
    } catch {
      result.textContent = '복사하지 못했습니다. 진행 상황 보기를 길게 눌러 링크를 복사해 주세요.';
    }
  });
  box.append(
    el('h3','진행 상황을 확인하세요'),
    el('p','링크를 가진 사람은 볼 수 있어요. 본인만 보관해 주세요.',{class:'status-warning'}),
    el('div',null,{class:'status-receipt-actions'}),result,
    el('p',null,{class:'fine status-lost'}),
  );
  box.querySelector('.status-receipt-actions').append(statusLink,copy);
  box.querySelector('.status-lost').append('링크를 잃어버렸다면 ',link('0507-1402-5055로 전화해 주세요',PHONE),'.');
  receipt.append(box);
}
