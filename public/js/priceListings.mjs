// Homes that are open now, shown under the price table of the same neighborhood or complex.
// The section stays hidden when there is nothing to show or the list cannot be read.
import {browseRepository, listingPrice, selectListings, transactionType} from '../jamsilsari/js/platformListings.mjs';
import {factLine, loadComplexes, matchComplex} from '../jamsilsari/js/complexData.mjs';
import {safeImageUrl} from './publicRenderSecurity.mjs';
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
  const photo = (Array.isArray(row.images) ? row.images : []).map(safeImageUrl).find(Boolean);
  if (photo) {
    const image = document.createElement('img');
    Object.assign(image,{className:'ap-homes__photo',alt:'',loading:'lazy',decoding:'async',referrerPolicy:'no-referrer',width:96,height:96,src:photo});
    image.addEventListener('error',() => image.remove(),{once:true});
    link.append(image);
  }
  if (row.title) add(link,'span',row.title,'ap-homes__title');
  add(link,'span',[transactionType(row),row.dong].filter(Boolean).join(' '),'ap-homes__kind');
  add(link,'strong',listingPrice(row));
  add(link,'span',factLine(row).join(', '));
  add(link,'span',[listingNumberLabel(row),`${row.status.dateLabel} ${day.format(new Date(row.status.verifiedAt))}`,
    row.status.needsReview && row.status.label].filter(Boolean).join(', '),'ap-homes__note');
  add(link,'span',photo ? '사진과 자세한 내용 보기' : '자세한 내용 보기','ap-homes__more');
  item.append(link);
  return item;
}

// The list sits below the price table, so the top of the page says it is there.
export function addJump(section, count, place) {
  const lead = document.querySelector('.ap-hero .lr-lead');
  if (!lead) return;
  section.id ||= 'open-homes';
  const line = document.createElement('p');
  line.className = 'ap-homes-jump';
  const link = add(line,'a',`지금 나와 있는 ${place && !section.dataset.complex ? `${place} ` : ''}매물 ${count}건 보기`);
  link.href = `#${section.id}`;
  lead.after(line);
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
  addJump(section,found.length,place);
}

if (typeof document !== 'undefined') {
  const section = document.querySelector('[data-price-listings]');
  if (section) import('../jamsilsari/js/client.mjs').then(({getClient}) => showPriceListings(section,browseRepository(getClient())))
    .catch(() => { /* The price page is complete without this list. */ });
}
