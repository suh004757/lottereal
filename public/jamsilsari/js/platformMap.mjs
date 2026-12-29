import {$,el} from './shared.mjs';
const DONG = /^[가-힣0-9· ]{1,15}동$/;
const CITY = /^[가-힣 ]{2,24}$/;

// Only geocode a neighbourhood. Never send a listing address, building or unit
// to the map provider.
export function coarseMapQueries(rows = []) {
  return coarseMapGroups(rows).map(group => group.query);
}

export function coarseMapGroups(rows = []) {
  const grouped = new Map();
  for (const row of rows) {
    const dong = [row?.dong,row?.district].find(value => typeof value === 'string' && DONG.test(value.trim()))?.trim();
    if (!dong) continue;
    const city = typeof row?.city === 'string' && CITY.test(row.city.trim()) ? row.city.trim() : '';
    const query = city ? `${city} ${dong}` : dong;
    const group = grouped.get(query) ?? {query,confirmed:0,adUnconfirmed:0};
    if (row?.status?.tier === 'ad_unconfirmed') group.adUnconfirmed++;
    else group.confirmed++;
    grouped.set(query,group);
  }
  return [...grouped.values()];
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
      const groups = coarseMapGroups(getRows());
      if (!groups.length) {region.textContent = '표시할 동 위치가 없습니다.'; return;}
      const geocoder = new maps.services.Geocoder();
      const positions = await Promise.all(groups.map(group => new Promise(resolve => {
        geocoder.addressSearch(group.query,(rows,status) => resolve(status === maps.services.Status.OK && rows[0] ? {...group,row:rows[0]} : null));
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
        // A circle, not a pin: the page knows the neighbourhood, not the building.
        const unconfirmedOnly = hit.adUnconfirmed > 0 && hit.confirmed === 0;
        new maps.Circle({map,center:position,radius:450,strokeWeight:2,strokeColor:unconfirmedOnly ? '#9a5c00' : '#23558f',strokeOpacity:.8,fillColor:unconfirmedOnly ? '#f5a623' : '#1d47b2',fillOpacity:.12});
        const counts = [hit.confirmed ? `확인 ${hit.confirmed}` : '',hit.adUnconfirmed ? `재확인 필요 ${hit.adUnconfirmed}` : ''].filter(Boolean).join(', ');
        new maps.CustomOverlay({map,position,content:el('span',`${hit.query.split(' ').at(-1)}${hit.adUnconfirmed ? ', ' : ' · '}${counts}`,{class:hit.adUnconfirmed ? 'map-label has-unconfirmed' : 'map-label'})});
        bounds.extend(position);
      }
      if (found.length > 1) map.setBounds(bounds,90,90,60,90);
      region.append(el('p','동 단위로만 표시합니다. 정확한 위치는 문의해 주세요.',{class:'map-note'}));
    } catch {if (generation === request && !region.hidden) region.textContent = '지도를 열 수 없습니다. 지도 없이도 매물 정보는 계속 볼 수 있습니다.';}
  });
}
