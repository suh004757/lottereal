import {$,el,requireResult,failureCallAfter} from './shared.mjs';
import {koreanPhone,phoneError} from '../../js/utils/formInput.mjs';
import {callPublicRpc} from './privateLink.mjs';
import {browseRepository,loadDetail,listingPrice,transactionType} from './platformListings.mjs';
import {safeImageUrl} from '../../js/publicRenderSecurity.mjs';
import {listingNumberLabel} from '../../js/utils/listingNumber.mjs';
import {appendStatusReceipt,statusToken} from './requestStatusIntegration.mjs';
import {VISIT_VERSION} from './visitModel.mjs';
import {visitChoices} from './visitChoices.mjs';

const form = $('#visit-form'), notice = $('[data-visit-message]');
const failureCall = failureCallAfter(notice);
form.addEventListener('submit',event => event.preventDefault());
const id = new URLSearchParams(location.search).get('id');
start().catch(() => {$('#visit-unavailable').hidden = false;}).finally(() => {$('#visit-loading').hidden = true;});

async function start() {
  if (await callPublicRpc('pf_visit_enabled',{}) !== true) throw new Error('visit disabled');
  const {getClient} = await import('./client.mjs');
  const client = getClient();
  const row = await loadDetail(browseRepository(client),id);
  if (!row?.legalDisplay || row.status.completed) throw new Error('listing unavailable');
  const summary = $('#visit-summary'), d = row.legalDisplay;
  const image = Array.isArray(row.images) && row.images.map(safeImageUrl).find(Boolean);
  if (image) summary.append(el('img',null,{src:image,alt:'',referrerpolicy:'no-referrer'}));
  const facts = el('div');
  facts.append(el('strong',`${transactionType(row)} ${listingPrice(row)}`));
  const floor = d.floor_band || (Number.isInteger(d.floor) ? (d.floor < 0 ? `지하 ${-d.floor}층` : `${d.floor}층`) : null);
  facts.append(el('p',[row.dong,floor,listingNumberLabel(row)].filter(Boolean).join(', ')));
  if (row.status.tier === 'ad_unconfirmed') facts.append(el('p',row.status.tierLabel),el('p',row.status.explanation,{class:'fine'}));
  summary.append(facts); summary.hidden = false;
  const choices = visitChoices(form.querySelector('[data-visit-choices]'));
  const submit = form.querySelector('[type=submit]');
  form.addEventListener('submit',async event => {
    event.preventDefault(); if (submit.disabled) return;
    notice.textContent = '';failureCall.hidden = true;
    const dates = choices(notice); if (!dates) return;
    const phone = koreanPhone(form.elements.phone.value,{maxLength:11});
    if (!phone) {notice.textContent = phoneError(form.elements.phone.value,11);form.elements.phone.focus();return;}
    submit.disabled = true;
    try {
      const result = await requireResult(client.rpc('pf_submit_visit_with_status',{
        p_listing_id:id,...dates,p_phone:phone,p_privacy_version:VISIT_VERSION,
      }));
      const token = statusToken(result);
      const receipt = el('section',null,{tabindex:'-1'});
      receipt.append(el('h2','남겨 주셔서 고마워요'),el('p',token ? '중개사가 확인하고 연락드려요.' : '앞서 받은 진행 상황 링크가 있다면 그 링크에서 확인해 주세요.'));
      appendStatusReceipt(receipt,token);form.replaceWith(receipt);receipt.focus();
    } catch (error) {
      notice.textContent = error?.code === '55000' ? '지금은 이 매물에 요청을 남길 수 없어요. 전화로 문의해 주세요.'
        : error?.code === '22023' && error.message === 'invalid visit choices' ? '고른 날짜나 시간대를 보낼 수 없어요. 날짜와 시간대를 다시 골라 주세요.'
        : '요청을 보내지 못했어요. 잠시 후 다시 시도하거나 전화해 주세요.';
      failureCall.hidden = false;
      notice.focus();
    } finally {submit.disabled = false;}
  });
  form.hidden = false;
}
