const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const VIEW = 'pf_public_listing_numbers';
const FIELDS = 'listing_id,listing_number,is_imported,registered_on';
const EXTERNAL = /^[0-9]{1,64}$/;
const OWN = /^([가-힣]+[0-9]{0,2})\s+([1-9][0-9]{0,18})번$/;

export function listingNumberKey(value) {
  const text = String(value ?? '').trim();
  if (EXTERNAL.test(text)) return text;
  const match = /^([가-힣]+(?:[0-9]{1,2}(?=\s))?)\s*([1-9][0-9]{0,18})\s*번?$/.exec(text);
  return match ? `${match[1]}:${match[2]}` : '';
}

export function listingNumberLabel(row, detail = false) {
  const number = row?.listing_number;
  if (typeof number !== 'string' || !(row.is_imported ? EXTERNAL : OWN).test(number)) return '';
  return `매물번호 ${number}${detail && row.is_imported ? ' (직방과 같은 번호)' : ''}`;
}

export function matchesListingNumber(row, value) {
  const key = listingNumberKey(value);
  return Boolean(key && listingNumberLabel(row) && listingNumberKey(row.listing_number) === key);
}

export function listingNumberElement(row, detail = false) {
  const text = listingNumberLabel(row, detail);
  if (!text) return null;
  const node = document.createElement('p');
  node.className = 'listing-number';
  node.textContent = text;
  return node;
}

// Optional read, so a site can be released before 072 (or stay up during rollback).
async function safeRead(read) {
  try {
    const {data,error} = await read();
    if (!error && Array.isArray(data)) return data.filter(row => ID.test(row?.listing_id ?? '') && listingNumberLabel(row));
  } catch { /* No number is safer than guessing one from an address or advertisement. */ }
  return [];
}

export async function attachListingNumbers(client, listings, {admin = false} = {}) {
  const ids = [...new Set(listings.map(row => row.id).filter(id => ID.test(id ?? '')))];
  const numbers = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset,offset + 100);
    const rows = await safeRead(() => admin ? client.rpc('pf_admin_listing_numbers',{p_ids:batch}) :
      client.from(VIEW).select(FIELDS).in('listing_id',batch));
    for (const row of rows) numbers.set(row.listing_id,row);
  }
  return listings.map(row => {
    const number = numbers.get(row.id);
    return number ? {...row,listing_number:number.listing_number,is_imported:number.is_imported,
      ...(number.is_imported && /^20\d{2}-\d{2}-\d{2}$/.test(number.registered_on ?? '') ? {ad_registered_on:number.registered_on} : {})} : row;
  });
}

export function findPublicListingNumbers(client, values) {
  const keys = [...new Set(values.map(listingNumberKey).filter(Boolean))];
  if (!keys.length) return [];
  return safeRead(() => client.from(VIEW).select(FIELDS).in('search_key',keys));
}

// A re-posted ad gets a new number. Inquiries keep the old one, so follow it to the home that is public now.
export async function findFormerListingNumbers(client, values) {
  const numbers = [...new Set(values.map(value => String(value ?? '').trim()).filter(value => EXTERNAL.test(value)))];
  if (!numbers.length) return [];
  try {
    const {data,error} = await client.from('pf_public_listing_old_numbers').select('old_number,listing_id').in('old_number',numbers);
    if (!error && Array.isArray(data)) return data.filter(row => ID.test(row?.listing_id ?? '') && numbers.includes(row.old_number))
      .map(row => ({listing_id:row.listing_id,listing_number:row.old_number,is_imported:true}));
  } catch { /* The row keeps its inquiry link. */ }
  return [];
}
