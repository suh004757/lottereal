// Homes that are open now, shown under the price table of the same neighborhood or complex.
// The section stays hidden when there is nothing to show or the list cannot be read.
import {browseRepository, listingPrice, selectListings, transactionType} from '../jamsilsari/js/platformListings.mjs';
import {factLine, loadComplexes, matchComplex} from '../jamsilsari/js/complexData.mjs';
import {listingNumberLabel} from './utils/listingNumber.mjs';

const LIMIT = 4;
const day = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric'});

export function pickListings(rows, {place = '', complex = '', complexes = []} = {}) {
  const near = place ? rows.filter(row => row.dong === place) : rows;
  const kept = complex ? near.filter(row => matchComplex(row,complexes)?.slug === complex) : near;
  // Homes for a year or more come first on pages about yearly prices.
  const turn = new Map(kept.map(row => [row,0]));
  if (!place) {
    // The page for the whole district starts with one home from each neighborhood.
    const seen = new Map();
    for (const row of kept) {turn.set(row,seen.get(row.dong) ?? 0);seen.set(row.dong,turn.get(row)+1);}
  }
  return [...kept].sort((a,b) => (transactionType(a) === '단기임대') - (transactionType(b) === '단기임대') || turn.get(a) - turn.get(b));
}

function add(parent, tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function card(row) {
  const item = document.createElement('li');
  const link = document.createElement('a');
  link.href = new URL(`../jamsilsari/listing.html?id=${encodeURIComponent(row.id)}`,import.meta.url).href;
  add(link,'span',[transactionType(row),row.dong].filter(Boolean).join(' '),'ap-homes__kind');
  add(link,'strong',listingPrice(row));
  add(link,'span',factLine(row).join(', '));
  add(link,'span',[listingNumberLabel(row),`${row.status.dateLabel} ${day.format(new Date(row.status.verifiedAt))}`,
    row.status.needsReview && row.status.label].filter(Boolean).join(', '),'ap-homes__note');
  add(link,'span','사진과 자세한 내용 보기','ap-homes__more');
  item.append(link);
  return item;
}

export async function showPriceListings(section, repository) {
  const {place = '',complex = ''} = section.dataset;
  const {listings,verifications} = await repository.all();
  const rows = selectListings(listings,verifications);
  if (!pickListings(rows,{place}).length) return;
  const {complexes} = complex ? await loadComplexes() : {complexes:[]};
  const found = pickListings(rows,{place,complex,complexes});
  if (!found.length) return;
  section.querySelector('[data-count]').textContent = `${found.length}건`;
  section.querySelector('ul').replaceChildren(...found.slice(0,LIMIT).map(card));
  section.querySelector('[data-all]').hidden = found.length <= LIMIT;
  section.hidden = false;
}

if (typeof document !== 'undefined') {
  const section = document.querySelector('[data-price-listings]');
  if (section) import('../jamsilsari/js/client.mjs').then(({getClient}) => showPriceListings(section,browseRepository(getClient())))
    .catch(() => { /* The price page is complete without this list. */ });
}
