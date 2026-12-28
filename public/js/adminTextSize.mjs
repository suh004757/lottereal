const KEY = 'lr_admin_large_text';
const CLASS = 'admin-large-text';

export function adminUsesLargeText() {
  return document.documentElement.classList.contains(CLASS);
}

export function setAdminLargeText(large) {
  document.documentElement.classList.toggle(CLASS,large);
  try { localStorage.setItem(KEY,large ? '1' : '0'); } catch { /* still applies on this page */ }
}

if (typeof document !== 'undefined') {
  try { document.documentElement.classList.toggle(CLASS,localStorage.getItem(KEY) === '1'); }
  catch { /* storage may be unavailable */ }
}
