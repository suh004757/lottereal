import {el} from './shared.mjs';
import {KAKAO_JS_KEY} from './config.mjs';
import {BRAND_NAME} from './brand.mjs';
import {TYPES} from './platformListings.mjs';
import {safeImageUrl} from '../../js/publicRenderSecurity.mjs';

const SDK = 'https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js';
const INTEGRITY = 'sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj';
const dateFormat = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'long',day:'numeric'});
let pending;

function kakaoSdk() {
  if (!/^[a-f0-9]{32}$/i.test(KAKAO_JS_KEY)) return Promise.reject(new Error('Kakao sharing not configured'));
  pending ??= new Promise((resolve,reject) => {
    const script = el('script',null,{src:SDK,integrity:INTEGRITY,crossorigin:'anonymous',referrerpolicy:'no-referrer'});
    const timer = setTimeout(fail,5000);
    function fail() {
      clearTimeout(timer);script.remove();reject(new Error('Kakao SDK unavailable'));
    }
    script.addEventListener('error',fail,{once:true});
    script.addEventListener('load',() => {
      try {
        const sdk = window.Kakao;
        if (!sdk.isInitialized()) sdk.init(KAKAO_JS_KEY);
        if (!sdk.isInitialized() || typeof sdk.Share?.sendDefault !== 'function') throw new Error();
        clearTimeout(timer);resolve(sdk);
      } catch {fail();}
    },{once:true});
    document.head.append(script);
  }).catch(error => {pending = undefined;throw error;});
  return pending;
}

export function listingShare({id,member,complex,type,price,dong,area,images,confirmed,dateLabel = '확인일'},base) {
  const url = new URL('listing.html',base);
  url.searchParams.set('id',id);
  if (member) url.searchParams.set('source','member');
  if (complex) url.searchParams.set('complex',complex);
  const title = [TYPES.includes(type) ? type : '',price].filter(Boolean).join(' ') || '매물 상세';
  const description = [/^[가-힣]{1,10}\d{0,2}동$/.test(dong ?? '') ? dong : '',
    Number.isFinite(area) && area > 0 ? `전용 ${area}㎡` : '',
    Number.isFinite(Date.parse(confirmed)) ? `${dateLabel} ${dateFormat.format(new Date(confirmed))}` : ''].filter(Boolean).join(dateLabel === '올린 날' ? ', ' : ' · ');
  const first = (Array.isArray(images) ? images : []).map(safeImageUrl).find(Boolean);
  const image = first ? new URL(first,base) : null;
  // Never forward query strings or private/signed member photo URLs to the provider.
  const photo = image?.protocol === 'https:' && !image.search && !image.hash && !/\/storage\/v1\/object\/(?!public\/)/.test(image.pathname) &&
    !(member && image.origin !== url.origin) ? image.href : '';
  return {url:url.href,title,description,photo};
}

export function complexShare({slug,name,dong},base) {
  const url = new URL('complex.html',base);
  url.searchParams.set('id',slug);
  return {url:url.href,title:`${name} 실거래가`,description:`${dong} · 면적별 실거래가와 지금 매물`};
}

export function kakaoCard({url,title,description,photo}) {
  const link = {webUrl:url,mobileWebUrl:url};
  return {objectType:'feed',content:{title,description,imageUrl:photo || new URL('og-jamsilsari.png',url).href,link}};
}

export function shareButton(data) {
  const group = el('div',null,{class:'share-control'});
  const button = el('button','공유',{type:'button','aria-haspopup':'dialog'});
  const dialog = el('dialog',null,{class:'share-dialog','aria-label':'공유'});
  const heading = el('h2','공유');
  const close = el('button','닫기',{type:'button'});
  const options = el('div',null,{class:'share-options'});
  const kakao = el('button',null,{type:'button'});
  const icon = el('img',null,{src:'assets/kakaotalk_sharing_btn_small.png',width:'34',height:'35',alt:''});
  kakao.append(icon,'카카오톡으로 보내기');
  const copy = el('button','링크 복사',{type:'button'});
  const feedback = el('p',null,{role:'status'});
  const address = el('input',null,{readonly:'',value:data.url,'aria-label':'공유 링크',hidden:''});
  options.append(kakao,copy);
  const native = {title:`${data.title} | ${BRAND_NAME}`,url:data.url};
  if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(native))) {
    const other = el('button','다른 앱으로 보내기',{type:'button'});
    other.addEventListener('click',async () => {
      const request = opening;
      try {await navigator.share(native);if (isCurrent(request)) dialog.close();}
      catch (error) {
        if (error?.name !== 'AbortError' && isCurrent(request)) offerCopy('공유를 열지 못했어요. 링크를 직접 복사하거나 ‘링크 복사’를 눌러 주세요.');
      }
    });
    options.append(other);
  }
  let sdk, opening = 0;
  const isCurrent = request => dialog.open && request === opening;
  function offerCopy(message) {
    feedback.textContent = message;
    address.hidden = false;address.focus();address.select();
  }
  copy.addEventListener('click',async () => {
    const request = opening;
    try {
      await navigator.clipboard.writeText(data.url);
      if (!isCurrent(request)) return;
      if (document.activeElement === address) copy.focus();
      address.hidden = true;feedback.textContent = '링크를 복사했어요.';
    } catch {
      if (isCurrent(request)) offerCopy('자동으로 복사하지 못했어요. 선택된 링크를 직접 복사해 주세요.');
    }
  });
  kakao.addEventListener('click',async () => {
    const request = opening;
    try {
      if (!sdk) {
        kakao.disabled = true;feedback.textContent = '카카오톡 공유를 준비하고 있어요.';
        sdk = await kakaoSdk();
        if (!isCurrent(request)) return;
        if (navigator.userActivation?.isActive !== true) {
          feedback.textContent = '공유 준비가 끝났어요. 카카오톡 버튼을 다시 눌러 주세요.';
          kakao.disabled = false;kakao.focus();return;
        }
      }
      if (dialog.open) feedback.textContent = '';
      const result = sdk.Share.sendDefault(kakaoCard(data));
      await result;
    } catch (error) {
      if (error?.name !== 'AbortError' && isCurrent(request)) offerCopy('카카오톡 공유를 열지 못했어요. 링크를 직접 복사하거나 ‘링크 복사’를 눌러 주세요.');
    } finally {kakao.disabled = false;}
  });
  button.addEventListener('click',() => {
    opening++;feedback.textContent = '';address.hidden = true;dialog.showModal();
  });
  close.addEventListener('click',() => dialog.close());
  dialog.addEventListener('close',() => button.focus());
  dialog.append(close,heading,options,feedback,address);group.append(button,dialog);
  return group;
}
