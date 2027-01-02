import { reportCounter } from './siteCounts.mjs';
import { isAutomatedBrowser } from './utils/automatedBrowser.mjs';

const SAFE_REPORT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isReportAction(href, page) {
  let url;
  try { url = new URL(href, page); } catch { return false; }
  if (url.protocol === 'tel:') return true;
  if (url.origin !== page.origin) return false;
  if (/^\/jamsilsari\/(?:seek|request|listing)\.html$/.test(url.pathname)) return true;
  return /^\/jamsilsari\/(?:index\.html)?$/.test(url.pathname)
    && (!url.hash || url.hash === '#listings');
}

export function mountReportCounts(win, doc, rpc) {
  const slug = doc.body?.dataset?.reportSlug;
  const page = new URL(win.location.href);
  if (!slug || slug.length > 200 || !SAFE_REPORT_SLUG.test(slug)
    || page.pathname !== `/reports/${slug}.html` || isAutomatedBrowser(win.navigator)) return;
  const send = reportCounter(win, slug, rpc);
  const article = doc.querySelector('.lr-report-body');
  const headings = article?.querySelectorAll('h2,h3,h4,h5,h6');
  const last = headings?.[headings.length - 1];
  let required = Infinity;
  let reached = false, read = false, away = false;
  let elapsed = 0, started = null, timer;

  function update() {
    win.clearTimeout(timer);
    const now = win.performance.now();
    if (started !== null) elapsed += now - started;
    started = !away && doc.visibilityState === 'visible' && send('report_open') ? now : null;
    if (started === null || !reached || read) return;
    if (elapsed >= required) read = send('report_read');
    else timer = win.setTimeout(update, Math.ceil(required - elapsed));
  }

  if (last && win.IntersectionObserver) {
    const range = doc.createRange();
    range.selectNodeContents(article);
    range.setEndBefore(last);
    // Require at least 15s and about 12 non-space characters per second up to the last heading.
    required = Math.max(15_000, Math.ceil(range.toString().replace(/\s/g, '').length * 1000 / 12));
    const observer = new win.IntersectionObserver(entries => {
      if (!away && doc.visibilityState === 'visible' && entries.some(entry => entry.intersectionRatio > 0)) {
        reached = true;
        observer.disconnect();
        update();
      }
    }, {threshold: 0.01});
    observer.observe(last);
    // A prerendered/hidden page may first intersect before the visitor sees it.
    doc.addEventListener('visibilitychange', () => {
      if (!reached && doc.visibilityState === 'visible') {
        observer.unobserve(last);
        observer.observe(last);
      }
    });
  }
  doc.addEventListener('visibilitychange', update);
  win.addEventListener('pagehide', () => { away = true; update(); });
  win.addEventListener('pageshow', () => { away = false; update(); });
  doc.addEventListener('click', event => {
    if (event.target.closest?.('[data-notice-allow], [data-notice-required]')) win.setTimeout(update, 0);
    const link = event.target.closest?.('a[href]');
    if (link && !away && doc.visibilityState === 'visible' && isReportAction(link.href, page)
      && send('report_open')) send('report_action');
  }, true);
  update();
}

if (typeof document !== 'undefined') {
  try { mountReportCounts(window, document); } catch { /* Never interrupt the article. */ }
}
