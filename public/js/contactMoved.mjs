// The written form moved to 잠실살이. Old links, bookmarks and search results still arrive here.
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function movedInquiry(search,hash) {
  const params = new URLSearchParams(search), listing = params.get('listingId'), number = params.get('listing'), source = params.get('source');
  if (params.get('intent') === 'listing') return 'jamsilsari/seek.html';
  if (ID.test(listing || '')) return `jamsilsari/listing.html?id=${listing}#ask`;
  if (number && source) return `jamsilsari/inquiry.html?${new URLSearchParams({source,ref:number})}`;
  return hash === '#inquiry-options' || params.has('intent') || params.get('from') === 'jamsilsari' ? 'jamsilsari/inquiry.html' : null;
}
if (globalThis.location) {
  const target = movedInquiry(location.search,location.hash);
  if (target) location.replace(target);
}
