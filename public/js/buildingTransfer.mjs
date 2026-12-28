import {specificUse} from './buildingRegister.mjs';

const key = 'building-register-handoff';
const lifetime = 15*60*1000;
const account = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export function saveBuildingTransfer(target, data, actor) {
  if (!account(actor)) {clearBuildingTransfers();return false;}
  try {sessionStorage.setItem(`${key}:${target}`,JSON.stringify({...data,actor,expires:Date.now()+lifetime}));return true;}
  catch {return false;}
}
export function takeBuildingTransfer(target,actor) {
  if (!account(actor)) {clearBuildingTransfers();return null;}
  try {
    const slot = `${key}:${target}`;
    const raw = sessionStorage.getItem(slot);sessionStorage.removeItem(slot);
    const data = JSON.parse(raw);
    return data?.expires > Date.now() && typeof data.address === 'string' && data.address.length <= 200 &&
      data.actor === actor ? data : null;
  } catch {return null;}
}
export function clearBuildingTransfers() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const slot = sessionStorage.key(index);
      if (slot === key || slot?.startsWith(`${key}:`)) sessionStorage.removeItem(slot);
    }
  } catch { /* Private storage is best effort. */ }
}
export function buildingListingValues(data,addressName) {
  const b = data.building ?? {}, u = data.unit ?? {};
  return {[addressName]:data.address,use:specificUse(b),approved_on:b.approvalDate,total_floors:b.aboveFloors,
    parking:Number.isFinite(b.parking) ? b.parking : null,parking_basis:Number.isFinite(b.parking) ? '건축물대장상 총' : null,
    area:u.area,floor:u.floor};
}
