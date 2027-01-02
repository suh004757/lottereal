import {dongOf} from './legalListing.mjs';
import {wonFromManwon} from './displayMoney.mjs';
import {stayMoveIn,weeklyAmount} from './shortStayDisplay.mjs';

export const complexHref = slug => `complex.html?id=${encodeURIComponent(slug)}`;
export const factsOf = row => row.legalDisplay ?? row.legal_display ?? {};
export const typeKey = {'매매':'sale','전세':'jeonse','월세':'wolse'};
export const norm = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^가-힣a-z0-9]/g,'');
const aliases = {'jamsil-els':['엘스'],'jamsil-jugong-5':['주공5','주공5단지','잠실주공5'],'jangmi-1':['장미1차'],'jangmi-2':['장미2차']};
export const complexNames = c => [c.name,c.officialName,...(aliases[c.slug] || [])].filter(Boolean);
const names = c => complexNames(c).map(norm);
export function searchComplexes(complexes, query) {
  const needle = norm(query);
  return needle ? complexes.filter(c => names(c).some(name => name.includes(needle))) : [];
}
export function matchComplex(row, complexes) {
  const d = factsOf(row), dong = dongOf(d.location);
  if (!dong) return null;
  const haystacks = [row.title,d.location].map(text => String(text ?? '').normalize('NFKC').replace(/\s+/g,''));
  const matches = complexes.filter(c => names(c).some(name => {
    if (name === '엘스') return false; // use official complex names for price attribution
    return haystacks.some(text => new RegExp(`${name}(?![0-9])`).test(text));
  }));
  return matches.length === 1 && matches[0].dong === dong ? matches[0] : null;
}
let catalog;
export function loadComplexes() {
  return catalog ??= fetch(new URL('../data/complexes.json',import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('Complex data unavailable');
    const data = await response.json();
    if (!Array.isArray(data.complexes)) throw new Error('Invalid complex data');
    return data;
  }).catch(error => {catalog = undefined; throw error;});
}
export function money(value) {
  if (!Number.isFinite(value)) return '—';
  const n = Math.abs(value), eok = Math.floor(n / 10000), rest = n % 10000;
  return `${value < 0 ? '−' : ''}${eok ? `${eok.toLocaleString('ko-KR')}억` : ''}${!eok || rest ? `${eok ? ' ' : ''}${rest.toLocaleString('ko-KR',{maximumFractionDigits:4})}만` : ''}`;
}
export function listingFacts(row) {
  const d = factsOf(row), n = Number.isFinite;
  const short = row.transaction_type === '단기임대';
  return {
    '전용면적':n(d.area) ? `${d.area}㎡ (${(d.area / 3.305785).toFixed(1)}평)` : '',
    '층':d.floor_band || (n(d.floor) ? d.floor < 0 ? `지하 ${-d.floor}층` : `${d.floor}층` : ''),
    '방·욕실':[n(d.rooms) && `방 ${d.rooms}개`,n(d.baths) && `욕실 ${d.baths}개`].filter(Boolean).join(' / '),
    '관리비':short && n(d.weekly_fee) ? weeklyAmount(d.weekly_fee) : d.fee === 0 ? '없음' : n(d.fee) ? wonFromManwon(d.fee) : '',
    '입주일':short && d.move_in ? stayMoveIn(row) : d.move_in === '즉시' ? '즉시 입주' : /^\d{4}-\d{2}-\d{2}$/.test(d.move_in ?? '') ? `${d.move_in} 입주` : ''
  };
}
// One line for cards and detail tops; a bare amount beside the price needs its name.
export const factLine = row => Object.entries(listingFacts(row)).filter(([,value]) => value).map(([label,value]) => label === '관리비' ? `${label} ${value}` : value);
