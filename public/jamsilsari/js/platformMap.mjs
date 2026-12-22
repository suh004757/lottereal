import {$,el} from './shared.mjs';
const DONG = /^[가-힣0-9· ]{1,15}동$/;
const CITY = /^[가-힣 ]{2,24}$/;

// Only geocode a neighbourhood. Never send a listing address, building or unit
// to the map provider.
export function coarseMapQueries(rows = []) {
  return [...new Set(rows.flatMap(row => {
    const dong = [row?.dong,row?.district].find(value => typeof value === 'string' && DONG.test(value.trim()))?.trim();
    if (!dong) return [];
    const city = typeof row?.city === 'string' && CITY.test(row.city.trim()) ? row.city.trim() : '';
    return [city ? `${city} ${dong}` : dong];
  }))];
}

export function enableMap(getRows,key) {
  const button = $('#map-button'), region = $('#map');
  let sdk, generation = 0;
  function load() {
    if (!sdk) sdk = new Promise((resolve,reject) => {
      const script = el('script',null,{src:`https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`});
      script.onload = () => {
        if (!window.kakao?.maps) reject(new Error('Map unavailable'));
        else window.kakao.maps.load(() => resolve(window.kakao.maps));
      };
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => {sdk = null; throw error;});
    return sdk;
  }
  button.hidden = false;
  button.addEventListener('click',async () => {
    const request = ++generation;
    const open = region.hidden;
    button.setAttribute('aria-expanded',String(open));
    button.textContent = open ? '지도 닫기' : '지도 보기';
    region.hidden = !open;
    if (!open) return;
    region.textContent = '동별 지도를 불러오는 중입니다.';
    try {
      const maps = await load();
      if (generation !== request || region.hidden) return;
      const queries = coarseMapQueries(getRows());
      if (!queries.length) {region.textContent = '표시할 동 위치가 없습니다.'; return;}
      const geocoder = new maps.services.Geocoder();
      const positions = await Promise.all(queries.map(query => new Promise(resolve => {
        geocoder.addressSearch(query,(rows,status) => resolve(status === maps.services.Status.OK && rows[0] ? {query,row:rows[0]} : null));
      })));
      if (generation !== request || region.hidden) return;
      const found = positions.filter(Boolean);
      if (!found.length) {region.textContent = '표시할 동 위치가 없습니다.'; return;}
      region.replaceChildren();
      const point = hit => new maps.LatLng(Number(hit.row.y),Number(hit.row.x));
      const map = new maps.Map(region,{center:point(found[0]),level:6});
      const bounds = new maps.LatLngBounds();
      for (const hit of found) {
        const position = point(hit);
        new maps.Marker({map,position,title:hit.query});
        bounds.extend(position);
      }
      if (found.length > 1) map.setBounds(bounds);
    } catch {if (generation === request && !region.hidden) region.textContent = '지도를 열 수 없습니다. 지도 없이도 매물 정보는 계속 볼 수 있습니다.';}
  });
}
