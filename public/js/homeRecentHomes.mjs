import {MEMBER_LISTINGS_ENABLED} from '../jamsilsari/js/config.mjs';
import {dongOf} from '../jamsilsari/js/legalListing.mjs';
import {JAMSILSARI_PUBLIC_VERIFICATION_SOURCE} from '../jamsilsari/js/publicVerification.mjs';

export function latestHomeLinks(officeRows, memberRows) {
  return [...officeRows.map(row => [row.listing_id,row.verified_at,row,false]),
    ...memberRows.map(row => [row.id,row.last_confirmed_at,row,true])]
    .filter(([id,date,{tier,transaction_type}]) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) &&
      Number.isFinite(Date.parse(date)) && tier !== 'withdrawn' && tier !== 'ad_unconfirmed' && ['매매','전세','월세'].includes(transaction_type))
    .sort((a,b) => Date.parse(b[1]) - Date.parse(a[1]) || a[0].localeCompare(b[0]))
    .slice(0,3).map(([id,,row,member],i) => {
      const area = row.legal_display?.area;
      const place = dongOf(row.legal_display?.location) || '집';
      const hasArea = typeof area === 'number' && Number.isFinite(area) && area > 0;
      const summary = `${row.transaction_type}${hasArea ? ` ${area}㎡` : ''}`;
      const label = `${i + 1}번째 매물: ${place} ${row.transaction_type}${hasArea ? ` 전용 ${area}㎡` : ''}`;
      return {summary,label,href:`jamsilsari/listing.html?id=${id}${member ? '&source=member' : ''}`};
    });
}

async function showRecentHomes(root) {
  try {
    const {getClient} = await import('../jamsilsari/js/client.mjs');
    const client = getClient();
    const read = async (source,columns,id,date,confirmedOnly = false) => {
      let query = client.from(source).select(columns);
      if (confirmedOnly) query = query.in('tier',['site_visit','owner_listed','tenant_listed']);
      const {data,error} = await query.order(date,{ascending:false}).order(id).limit(3).abortSignal(AbortSignal.timeout(8000));
      if (error || !Array.isArray(data)) throw new Error('Recent homes unavailable');
      return data;
    };
    const links = latestHomeLinks(...await Promise.all([
      read(JAMSILSARI_PUBLIC_VERIFICATION_SOURCE,'listing_id,verified_at,tier,transaction_type,legal_display','listing_id','verified_at',true),
      MEMBER_LISTINGS_ENABLED ? read('pf_public_member_listings','id,last_confirmed_at,transaction_type,legal_display','id','last_confirmed_at') : [],
    ]));
    if (!links.length) return;
    root.querySelector('ul').replaceChildren(...links.map(({summary,label,href}) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = href;
      link.textContent = summary;
      link.setAttribute('aria-label',label);
      link.title = label;
      item.append(link);
      return item;
    }));
    root.hidden = false;
  } catch { /* The introduction remains usable without this optional row. */ }
}

const root = globalThis.document?.querySelector('[data-recent-homes]');
if (root && 'IntersectionObserver' in globalThis) {
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    void showRecentHomes(root);
  },{rootMargin:'240px'});
  observer.observe(root.parentElement);
}
