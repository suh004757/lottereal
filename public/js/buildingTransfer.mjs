import {specificUse} from './buildingRegister.mjs';

const key = 'building-register-handoff';
const lifetime = 15*60*1000;
export function saveBuildingTransfer(target, data) {
  try {sessionStorage.setItem(`${key}:${target}`,JSON.stringify({...data,expires:Date.now()+lifetime}));return true;}
  catch {return false;}
}
export function takeBuildingTransfer(target,actor) {
  try {
    const slot = `${key}:${target}`;
    const raw = sessionStorage.getItem(slot);sessionStorage.removeItem(slot);
    const data = JSON.parse(raw);
    return data?.expires > Date.now() && typeof data.address === 'string' && data.address.length <= 200 &&
      (target === 'lookup' || Boolean(actor) && data.actor === actor) ? data : null;
  } catch {return null;}
}
export function buildingListingValues(data,addressName) {
  const b = data.building ?? {}, u = data.unit ?? {};
  return {[addressName]:data.address,use:specificUse(b),approved_on:b.approvalDate,total_floors:b.aboveFloors,
    parking:Number.isFinite(b.parking) ? b.parking : null,parking_basis:Number.isFinite(b.parking) ? '건축물대장상 총' : null,
    area:u.area,floor:u.floor};
}
