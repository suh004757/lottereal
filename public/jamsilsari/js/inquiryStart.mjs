import {buildInquiryPayload} from '../../js/inquiryMvp.js';

// What a 롯데부동산 page was showing when its visitor pressed 문의하기.
export const ABOUT_KEY = 'inquiry-about';
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PLACES = {zigbang:'직방',dabang:'다방'};

export function readAbout(params,storage) {
  const number = params.get('ref') || '', place = params.get('source');
  if (Object.hasOwn(PLACES,place) && /^\d{5,12}$/.test(number)) return {id:null,number,place,title:`${PLACES[place]} 매물번호 ${number}`};
  const id = params.get('listing') || '';
  if (!ID.test(id)) return null;
  let title = '';
  try {
    const saved = JSON.parse(storage.getItem(ABOUT_KEY) || 'null');
    if (saved?.id === id) title = String(saved.title || '').trim().slice(0,160);
  } catch { /* The home is still known by its id. */ }
  return {id,number:'',place:null,title:title || '보고 계신 매물'};
}

export function generalPayload({about,fromMain = false,chosen = [],text,phone,consent}) {
  const payload = buildInquiryPayload({inquiryType:about ? 'listing' : 'consultation',sourceChannel:'platform',
    externalListingRef:about?.number || '',callbackTime:'anytime',phone,message:[...chosen,text].filter(Boolean).join(' '),privacyConsent:consent});
  payload.listingId = about?.id ?? null;
  payload.listingTitle = about?.title || '일반 문의';
  payload.metadata.entry_surface = 'jamsilsari-inquiry';
  const cameFrom = about?.place || (fromMain ? 'lottereal' : '');
  if (cameFrom) payload.metadata.came_from = cameFrom;
  return payload;
}
